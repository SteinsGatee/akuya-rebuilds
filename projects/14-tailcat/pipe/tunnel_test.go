package pipe

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/netip"
	"testing"
	"time"

	"gvisor.dev/gvisor/pkg/tcpip/adapters/gonet"
	"gvisor.dev/gvisor/pkg/tcpip/network/ipv4"
	"tailscale.com/types/key"
)

func TestTwoPeers(t *testing.T) {
	alice, bob := key.NewNode(), key.NewNode()
	a, err := openTunnel(alice, bob.Public(), 0, netip.AddrPort{}, false)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	l, err := gonet.ListenTCP(a.stack, receiver, ipv4.ProtocolNumber)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	port, err := a.Port()
	if err != nil {
		t.Fatal(err)
	}
	endpoint := netip.AddrPortFrom(netip.MustParseAddr("127.0.0.1"), uint16(port))
	b, err := openTunnel(bob, alice.Public(), 0, endpoint, true)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	bPort, err := b.Port()
	if err != nil {
		t.Fatal(err)
	}
	if err := a.pin(bob.Public(), netip.AddrPortFrom(endpoint.Addr(), uint16(bPort))); err != nil {
		t.Fatal(err)
	}
	for _, amount := range []int{0, 1, 4096, 1 << 20} {
		src := bytes.Repeat([]byte{0, 0xff, 0x24, 0x42}, amount)
		var dest bytes.Buffer
		done := make(chan error, 1)
		go func() {
			c, e := l.Accept()
			if e == nil {
				defer c.Close()
				e = Receive(c, &dest)
			}
			done <- e
		}()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		c, err := gonet.DialContextTCP(ctx, b.stack, receiver, ipv4.ProtocolNumber)
		cancel()
		if err != nil {
			t.Fatal(err)
		}
		c.SetDeadline(time.Now().Add(12 * time.Second))
		err = Transmit(c, bytes.NewReader(src))
		c.Close()
		if err != nil {
			stats := b.stack.Stats().TCP
			t.Fatalf("transfer of %d bytes: %v (retransmits=%d timeouts=%d)", len(src), err, stats.Retransmits.Value(), stats.Timeouts.Value())
		}
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(dest.Bytes(), src) {
			t.Fatal("corrupted stream")
		}
	}
	stranger, err := openTunnel(key.NewNode(), alice.Public(), 0, endpoint, true)
	if err != nil {
		t.Fatal(err)
	}
	defer stranger.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	if _, err := gonet.DialContextTCP(ctx, stranger.stack, receiver, ipv4.ProtocolNumber); err == nil {
		t.Fatal("unpaired key should not connect")
	}
}

func TestTruncated(t *testing.T) {
	a, b := net.Pipe()
	defer a.Close()
	go func() { b.Write([]byte{0, 5, 0, 1}); b.Close() }()
	if err := Receive(a, io.Discard); err == nil {
		t.Fatal("truncated stream accepted")
	}
}
