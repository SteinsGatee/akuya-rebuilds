package pipe

import (
	"bytes"
	"context"
	"crypto/x509"
	"io"
	"net/http/httptest"
	"net/netip"
	"testing"
	"time"

	"tailscale.com/derp/derpserver"
	"tailscale.com/types/key"
	"tailscale.com/types/logger"
)

func paired(t *testing.T, service Service, left, right Options) (*Session, *Session) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	l, err := Listen(ctx, service, left)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	ch := make(chan *Session, 1)
	failures := make(chan error, 1)
	go func() {
		s, err := l.Accept(ctx)
		if err != nil {
			failures <- err
			return
		}
		ch <- s
	}()
	b, err := Dial(ctx, l.Address(), service, right)
	if err != nil {
		select {
		case e := <-failures:
			t.Error(e)
		default:
		}
		t.Fatal(err)
	}
	t.Cleanup(func() { b.Close() })
	select {
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	case err := <-failures:
		t.Fatal(err)
	case a := <-ch:
		t.Cleanup(func() { a.Close() })
		if _, err = l.Accept(ctx); err == nil {
			t.Fatal("invitation used twice")
		}
		a.SetDeadline(time.Now().Add(12 * time.Second))
		b.SetDeadline(time.Now().Add(12 * time.Second))
		return a, b
	}
	return nil, nil
}

func TestInvitationAndPin(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	local := key.NewNode()
	approved := key.NewNode()
	l, err := Listen(ctx, Stream, Options{Key: local, Allow: approved.Public()})
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	address := l.Address()
	info, err := Inspect(address)
	if err != nil || info.Public != local.Public() || info.Service != Stream || !info.Direct.Addr().IsLoopback() {
		t.Fatal(info, err)
	}
	if _, err := Dial(ctx, address, Perf, Options{}); err == nil {
		t.Fatal("accepted service switch")
	}
	if _, err := Dial(ctx, address, Stream, Options{Allow: key.NewNode().Public()}); err == nil {
		t.Fatal("accepted another server")
	}
	done := make(chan error, 1)
	go func() {
		c, err := l.Accept(ctx)
		if err == nil {
			defer c.Close()
			if c.Peer != approved.Public() {
				t.Error("wrong peer")
			}
			var received bytes.Buffer
			err = Receive(c, &received)
			if received.String() != "hello, pair" {
				t.Error(received.String())
			}
		}
		done <- err
	}()
	deny, stop := context.WithTimeout(ctx, 120*time.Millisecond)
	if _, err := Dial(deny, address, Stream, Options{}); err == nil {
		t.Fatal("unknown key accepted")
	}
	stop()
	other, err := Dial(ctx, address, Stream, Options{Key: approved, Allow: local.Public()})
	if err != nil {
		t.Fatal(err)
	}
	if err := Transmit(other, bytes.NewBufferString("hello, pair")); err != nil {
		t.Fatal(err)
	}
	other.Close()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if _, err := l.Accept(ctx); err == nil {
		t.Fatal("accepted twice")
	}
}

func TestExpiredAndMalformed(t *testing.T) {
	info := Info{Public: key.NewNode().Public(), Service: Chat, Expires: time.Now().Add(-time.Second), Direct: netip.MustParseAddrPort("127.0.0.1:55001")}
	addr, _, _ := createAddress(info)
	if _, err := Dial(t.Context(), addr, Chat, Options{}); err == nil {
		t.Fatal("expired invitation")
	}
	for _, wrong := range []string{"", "tc-not-this-protocol", "pp1_AA", "pp1_!!!!!"} {
		if _, err := Inspect(wrong); err == nil {
			t.Fatal("malformed address")
		}
	}
	if _, err := Listen(t.Context(), Stream, Options{Bind: netip.MustParseAddrPort("0.0.0.0:0")}); err == nil {
		t.Fatal("wildcard bind")
	}
}

func TestPairedDERP(t *testing.T) {
	relay := derpserver.New(key.NewNode(), logger.Discard)
	defer relay.Close()
	server := httptest.NewTLSServer(derpserver.Handler(relay))
	defer server.Close()
	roots := x509.NewCertPool()
	roots.AddCert(server.Certificate())
	loop := netip.MustParseAddrPort("127.0.0.1:0")
	for _, direct := range []bool{false, true} {
		name := "derp"
		target := netip.AddrPort{}
		if direct {
			name = "derp->udp"
			target = loop
		}
		t.Run(name, func(t *testing.T) {
			a, b := paired(t, Chat, Options{Relay: server.URL + "/derp", Bind: loop, RelayRoots: roots}, Options{Bind: target, RelayRoots: roots})
			if a.Path() != name || b.Path() != name {
				t.Fatalf("expected %s, got %s %s", name, a.Path(), b.Path())
			}
			directBefore, relayBefore := a.SentPackets()
			if relayBefore == 0 {
				t.Fatal("the initial WireGuard exchange did not use DERP")
			}
			payload := bytes.Repeat([]byte("actual path"), 8192)
			out := make(chan error, 1)
			go func() { _, err := a.Write(payload); out <- err }()
			got := make([]byte, len(payload))
			if _, err := io.ReadFull(b, got); err != nil || !bytes.Equal(payload, got) {
				t.Fatal(err)
			}
			if err := <-out; err != nil {
				t.Fatal(err)
			}
			directAfter, relayAfter := a.SentPackets()
			if direct && directAfter <= directBefore {
				t.Fatal("no application datagrams went direct")
			}
			if !direct && (relayAfter <= relayBefore || directAfter != 0) {
				t.Fatal("relay-only peer did not stay relayed")
			}
		})
	}
}
