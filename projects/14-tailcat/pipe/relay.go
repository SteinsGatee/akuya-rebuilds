package pipe

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"net/url"
	"sync"
	"time"

	"github.com/tailscale/wireguard-go/conn"
	"tailscale.com/derp"
	"tailscale.com/derp/derphttp"
	"tailscale.com/net/netmon"
	"tailscale.com/types/key"
	"tailscale.com/types/logger"
)

// A DERP server forwards WireGuard datagrams between pinned public keys.
// Both machines make outbound connections. There is no tailnet registration.
type relayBind struct {
	priv     key.NodePrivate
	peer     key.NodePublic
	address  string
	mu       sync.Mutex
	client   *derphttp.Client
	endpoint conn.Endpoint
}

func relayTunnel(priv key.NodePrivate, peer key.NodePublic, address string, sending bool) (*tunnel, error) {
	u, err := url.Parse(address)
	if err != nil || u.Hostname() == "" || u.User != nil || u.Scheme != "https" {
		return nil, errors.New("expected an HTTPS DERP server URL")
	}
	return viaRelay(priv, peer, address, sending)
}

func viaRelay(priv key.NodePrivate, peer key.NodePublic, address string, sending bool) (*tunnel, error) {
	// The WireGuard device needs a stable IP:port label for cookie accounting.
	// DERP routes solely by the peer's key, never by this private address.
	remote := sender
	if sending {
		remote = receiver
	}
	endpoint := netip.AddrPortFrom(netip.AddrFrom4(remote.Addr.As4()), receiver.Port)
	label, err := conn.NewStdNetBind().ParseEndpoint(endpoint.String())
	if err != nil {
		return nil, err
	}
	rb := &relayBind{priv: priv, peer: peer, address: address, endpoint: label}
	return openWithBind(priv, peer, 0, endpoint, sending, rb, nil)
}

func (b *relayBind) ParseEndpoint(string) (conn.Endpoint, error) { return b.endpoint, nil }
func (b *relayBind) BatchSize() int                              { return 1 }
func (b *relayBind) SetMark(uint32) error                        { return nil }

func (b *relayBind) Open(port uint16) ([]conn.ReceiveFunc, uint16, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.client != nil {
		return nil, 0, conn.ErrBindAlreadyOpen
	}
	c, err := derphttp.NewClient(b.priv, b.address, logger.Discard, netmon.NewStatic())
	if err != nil {
		return nil, 0, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := c.Connect(ctx); err != nil {
		c.Close()
		return nil, 0, err
	}
	b.client = c
	receive := func(buf []byte, packets []conn.ReceivedPacket) (int, error) {
		for {
			msg, err := c.Recv()
			if err != nil {
				// Bind consumers distinguish intentional shutdown from transient I/O.
				b.mu.Lock()
				closed := b.client != c
				b.mu.Unlock()
				if closed {
					return 0, net.ErrClosed
				}
				return 0, err
			}
			packet, ok := msg.(derp.ReceivedPacket)
			if !ok || packet.Source != b.peer || len(packet.Data) > len(buf) {
				continue
			}
			packets[0] = conn.ReceivedPacket{Size: copy(buf, packet.Data), Endpoint: b.endpoint}
			return 1, nil
		}
	}
	return []conn.ReceiveFunc{receive}, port, nil
}

func (b *relayBind) Send(packets [][]byte, _ conn.Endpoint, offset int) error {
	b.mu.Lock()
	c := b.client
	b.mu.Unlock()
	if c == nil {
		return net.ErrClosed
	}
	for _, packet := range packets {
		if err := c.Send(b.peer, packet[offset:]); err != nil {
			return err
		}
	}
	return nil
}

func (b *relayBind) Close() error {
	b.mu.Lock()
	c := b.client
	b.client = nil
	b.mu.Unlock()
	if c != nil {
		return c.Close()
	}
	return nil
}
