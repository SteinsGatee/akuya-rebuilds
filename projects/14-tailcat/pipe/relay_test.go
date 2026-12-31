package pipe

import (
	"bytes"
	"context"
	"net/http/httptest"
	"testing"
	"time"

	"gvisor.dev/gvisor/pkg/tcpip/adapters/gonet"
	"gvisor.dev/gvisor/pkg/tcpip/network/ipv4"
	"tailscale.com/derp/derpserver"
	"tailscale.com/types/key"
	"tailscale.com/types/logger"
)

func TestRelay(t *testing.T) {
	service := derpserver.New(key.NewNode(), logger.Discard)
	defer service.Close()
	server := httptest.NewServer(derpserver.Handler(service))
	defer server.Close()
	url := server.URL + "/derp"
	alice, bob := key.NewNode(), key.NewNode()
	if _, err := relayTunnel(alice, bob.Public(), url, false); err == nil {
		t.Fatal("CLI should reject plaintext relay URL")
	}
	a, err := viaRelay(alice, bob.Public(), url, false)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	l, err := gonet.ListenTCP(a.stack, receiver, ipv4.ProtocolNumber)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	b, err := viaRelay(bob, alice.Public(), url, true)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	input := bytes.Repeat([]byte("red maple, blue boat\n"), 8192)
	done := make(chan error, 1)
	var output bytes.Buffer
	go func() {
		c, e := l.Accept()
		if e == nil {
			defer c.Close()
			e = Receive(c, &output)
		}
		done <- e
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	c, err := gonet.DialContextTCP(ctx, b.stack, receiver, ipv4.ProtocolNumber)
	if err != nil {
		t.Fatal(err)
	}
	c.SetDeadline(time.Now().Add(10 * time.Second))
	if err := Transmit(c, bytes.NewReader(input)); err != nil {
		t.Fatal(err)
	}
	c.Close()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(input, output.Bytes()) {
		t.Fatal("incorrect relayed stream")
	}
}
