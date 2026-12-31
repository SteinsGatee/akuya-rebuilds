package pipe

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"net"
	"net/netip"
	"sync"
	"sync/atomic"
	"time"

	"github.com/tailscale/wireguard-go/conn"
	"tailscale.com/derp"
	"tailscale.com/derp/derphttp"
	"tailscale.com/net/netmon"
	"tailscale.com/types/key"
	"tailscale.com/types/logger"
)

type packet struct {
	data []byte
	addr netip.AddrPort
	peer key.NodePublic
	err  error
}

type routes struct {
	udp      *net.UDPConn
	relay    *derphttp.Client
	incoming chan packet
	done     chan struct{}
	stop     sync.Once
}

func openRoutes(ctx context.Context, priv key.NodePrivate, bind, to netip.AddrPort, relay string, roots *x509.CertPool) (*routes, error) {
	r := &routes{incoming: make(chan packet, 256), done: make(chan struct{})}
	if bind.IsValid() && !concrete(bind) {
		return nil, errors.New("choose a specific local IP, not a wildcard")
	}
	var err error
	if relay != "" {
		if err := relayURL(relay); err != nil {
			return nil, err
		}
		c, err := derphttp.NewClient(priv, relay, logger.Discard, netmon.NewStatic())
		if err != nil {
			return nil, err
		}
		if roots != nil {
			c.TLSConfig = &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12}
		}
		if err := c.Connect(ctx); err != nil {
			c.Close()
			return nil, err
		}
		r.relay = c
	}
	if to.IsValid() {
		var local *net.UDPAddr
		if bind.IsValid() {
			local = net.UDPAddrFromAddrPort(bind)
		}
		r.udp, err = net.DialUDP("udp", local, net.UDPAddrFromAddrPort(to))
	} else if bind.IsValid() {
		r.udp, err = net.ListenUDP("udp", net.UDPAddrFromAddrPort(bind))
	}
	if err != nil {
		r.close()
		return nil, err
	}
	if r.udp != nil {
		go r.readUDP()
	}
	if r.relay != nil {
		go r.readRelay()
	}
	return r, nil
}

func (r *routes) local() netip.AddrPort {
	if r.udp == nil {
		return netip.AddrPort{}
	}
	return r.udp.LocalAddr().(*net.UDPAddr).AddrPort()
}

func (r *routes) close() {
	r.stop.Do(func() {
		close(r.done)
		if r.udp != nil {
			_ = r.udp.Close()
		}
		if r.relay != nil {
			_ = r.relay.Close()
		}
	})
}

func (r *routes) deliver(p packet) bool {
	select {
	case <-r.done:
		return false
	case r.incoming <- p:
		return p.err == nil
	}
}

func (r *routes) readUDP() {
	var data [2048]byte
	for {
		n, addr, err := r.udp.ReadFromUDPAddrPort(data[:])
		if !r.deliver(packet{data: bytes.Clone(data[:n]), addr: addr, err: err}) {
			return
		}
	}
}

func (r *routes) readRelay() {
	for {
		m, err := r.relay.Recv()
		if err != nil {
			r.deliver(packet{err: err})
			return
		}
		if p, ok := m.(derp.ReceivedPacket); ok && len(p.Data) <= 2048 {
			if !r.deliver(packet{data: bytes.Clone(p.Data), peer: p.Source}) {
				return
			}
		}
	}
}

func (r *routes) send(data []byte, addr netip.AddrPort, peer key.NodePublic) error {
	if !addr.IsValid() {
		return r.relay.Send(peer, data)
	}
	if r.udp.RemoteAddr() != nil {
		_, err := r.udp.Write(data)
		return err
	}
	_, err := r.udp.WriteToUDPAddrPort(data, addr)
	return err
}

type binding struct {
	*routes
	endpoint                 conn.Endpoint
	peer                     key.NodePublic
	replay, ack              []byte
	opened                   atomic.Bool
	direct                   atomic.Bool
	udpPackets, relayPackets atomic.Uint64
	mu                       sync.RWMutex
	candidate                netip.AddrPort
	probe                    []byte
	reached                  chan struct{}
}

func (b *binding) ParseEndpoint(string) (conn.Endpoint, error) { return b.endpoint, nil }
func (b *binding) BatchSize() int                              { return 1 }
func (b *binding) SetMark(uint32) error                        { return nil }
func (b *binding) Close() error {
	// WireGuard closes any *previously* opened bind before the initial Open.
	if b.opened.Load() {
		b.close()
	}
	return nil
}

func (b *binding) Open(uint16) ([]conn.ReceiveFunc, uint16, error) {
	if !b.opened.CompareAndSwap(false, true) {
		return nil, 0, conn.ErrBindAlreadyOpen
	}
	recv := func(buf []byte, packets []conn.ReceivedPacket) (int, error) {
		for {
			var p packet
			select {
			case <-b.done:
				return 0, net.ErrClosed
			case p = <-b.incoming:
			}
			if p.err != nil {
				select {
				case <-b.done:
					return 0, net.ErrClosed
				default:
				}
				return 0, p.err
			}
			if p.addr.IsValid() {
				b.mu.RLock()
				accepted := p.addr == b.candidate
				matched := accepted && b.probe != nil && bytes.Equal(p.data, b.probe)
				b.mu.RUnlock()
				if matched {
					select {
					case b.reached <- struct{}{}:
					default:
					}
					continue
				}
				if !accepted {
					continue
				}
			} else if p.peer != b.peer {
				continue
			}
			if len(b.replay) > 0 && bytes.Equal(p.data, b.replay) {
				_ = b.send(b.ack, p.addr, b.peer)
				continue
			}
			if len(p.data) < 4 || len(p.data) > len(buf) || p.data[0] > 4 {
				continue
			}
			packets[0] = conn.ReceivedPacket{Endpoint: b.endpoint, Size: copy(buf, p.data)}
			return 1, nil
		}
	}
	return []conn.ReceiveFunc{recv}, b.local().Port(), nil
}

func (b *binding) Send(packets [][]byte, _ conn.Endpoint, offset int) error {
	var addr netip.AddrPort
	if b.direct.Load() {
		b.mu.RLock()
		addr = b.candidate
		b.mu.RUnlock()
	}
	for _, p := range packets {
		if err := b.send(p[offset:], addr, b.peer); err != nil {
			return err
		}
		if addr.IsValid() {
			b.udpPackets.Add(1)
		} else {
			b.relayPackets.Add(1)
		}
	}
	return nil
}

// swap exchanges one bounded record over the authenticated WireGuard stream.
func swap(c net.Conn, payload []byte) ([]byte, error) {
	if len(payload) > 255 {
		return nil, errors.New("record too long")
	}
	if _, err := c.Write(append([]byte{byte(len(payload))}, payload...)); err != nil {
		return nil, err
	}
	var length [1]byte
	if _, err := io.ReadFull(c, length[:]); err != nil {
		return nil, err
	}
	data := make([]byte, int(length[0]))
	_, err := io.ReadFull(c, data)
	return data, err
}

// upgrade tests exactly one endpoint per peer. Both participants must opt in
// by explicitly binding an address. No interface enumeration or address scan.
// Data is relayed until BOTH directions receive the nonce sent inside WireGuard.
func (b *binding) upgrade(c net.Conn) error {
	if b.relay == nil {
		return nil
	}
	var nonce [24]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return err
	}
	var offer []byte
	if b.udp != nil {
		offer = append(nonce[:], b.local().String()...)
	}
	peer, err := swap(c, offer)
	if err != nil || len(offer) == 0 || len(peer) == 0 {
		return err
	}
	if len(peer) <= len(nonce) {
		return errors.New("short direct candidate")
	}
	addr, err := netip.ParseAddrPort(string(peer[len(nonce):]))
	if err != nil || !concrete(addr) || addr.Port() == 0 {
		return errors.New("bad direct candidate")
	}
	// Do not send loopback probes on behalf of a non-loopback listener.
	local := b.local().Addr()
	sameScope := local.IsLoopback() == addr.Addr().IsLoopback() &&
		local.IsPrivate() == addr.Addr().IsPrivate() && local.Is4() == addr.Addr().Is4()
	b.mu.Lock()
	b.candidate = addr
	b.probe = append([]byte("PPU1"), nonce[:]...)
	b.mu.Unlock()
	if _, err = swap(c, []byte("ready")); err != nil {
		return err
	}
	success := byte(0)
	if sameScope {
		challenge := append([]byte("PPU1"), peer[:len(nonce)]...)
		timer := time.NewTimer(600 * time.Millisecond)
		defer timer.Stop()
		pulse := time.NewTicker(100 * time.Millisecond)
		defer pulse.Stop()
	testing:
		for {
			if err = b.send(challenge, addr, b.peer); err != nil {
				break
			}
			select {
			case <-b.reached:
				success = 1
				break testing
			case <-pulse.C:
				continue
			case <-timer.C:
				break testing
			case <-b.done:
				return net.ErrClosed
			}
		}
	}
	answer, err := swap(c, []byte{success})
	if err == nil && success == 1 && bytes.Equal(answer, []byte{1}) {
		b.direct.Store(true)
	}
	return err
}
