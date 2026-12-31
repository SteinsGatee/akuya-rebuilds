package pipe

import (
	"bytes"
	"context"
	"crypto/x509"
	"errors"
	"net"
	"net/netip"
	"sync"
	"sync/atomic"
	"time"

	"github.com/tailscale/wireguard-go/conn"
	"gvisor.dev/gvisor/pkg/tcpip/adapters/gonet"
	"gvisor.dev/gvisor/pkg/tcpip/network/ipv4"
	"tailscale.com/types/key"
)

// Options configures a listener or client. Key is ephemeral unless supplied.
// Allow pins the other party to one public key. Relay is chosen by the listener.
// For DERP, providing a concrete Bind on both sides explicitly opts into UDP.
type Options struct {
	Key        key.NodePrivate
	Allow      key.NodePublic
	Bind       netip.AddrPort
	Relay      string
	Lifetime   time.Duration
	RelayRoots *x509.CertPool
}

// Listener accepts at most one authorized connection.
type Listener struct {
	network  *routes
	info     Info
	params   Options
	address  string
	secret   [32]byte
	used     atomic.Bool
	detached atomic.Bool
}

func Listen(ctx context.Context, kind Service, options Options) (*Listener, error) {
	if !kind.valid() {
		return nil, errors.New("unknown service")
	}
	if options.Key.IsZero() {
		options.Key = key.NewNode()
	}
	if options.Key.Public() == options.Allow {
		return nil, errors.New("cannot pair an identity with itself")
	}
	if options.Lifetime == 0 {
		options.Lifetime = 5 * time.Minute
	}
	if options.Lifetime < time.Second || options.Lifetime > 24*time.Hour {
		return nil, errors.New("invitation lifetime must be between 1s and 24h")
	}
	if !options.Bind.IsValid() && options.Relay == "" {
		options.Bind = netip.MustParseAddrPort("127.0.0.1:0")
	}
	network, err := openRoutes(ctx, options.Key, options.Bind, netip.AddrPort{}, options.Relay, options.RelayRoots)
	if err != nil {
		return nil, err
	}
	info := Info{Public: options.Key.Public(), Service: kind, Expires: time.Now().Add(options.Lifetime).Add(time.Second - time.Nanosecond).Truncate(time.Second), Relay: options.Relay}
	if info.Relay == "" {
		info.Direct = network.local()
	}
	address, secret, err := createAddress(info)
	if err != nil {
		network.close()
		return nil, err
	}
	return &Listener{network: network, params: options, info: info, address: address, secret: secret}, nil
}

// Address is a secret capability. Share only with the intended recipient.
func (l *Listener) Address() string { return l.address }
func (l *Listener) Close() error {
	if !l.detached.Load() {
		l.network.close()
	}
	return nil
}

// Session owns its network stack. Always Close it after use.
type Session struct {
	net.Conn
	Peer      key.NodePublic
	Service   Service
	bind      *binding
	transport *tunnel
	once      sync.Once
}

// SentPackets reports successful WireGuard datagram sends on each path.
// Pairing proofs and path probes are excluded.
func (s *Session) SentPackets() (direct, relayed uint64) {
	return s.bind.udpPackets.Load(), s.bind.relayPackets.Load()
}

func (s *Session) Path() string {
	if s.bind.direct.Load() {
		if s.bind.relay != nil {
			return "derp->udp"
		}
		return "udp"
	}
	return "derp"
}

func (s *Session) Close() error {
	var err error
	s.once.Do(func() {
		// gVisor lives only as long as this object. Leave it running while the
		// final receipt and FIN travel to the peer; an immediate stack teardown
		// could drop a successful Write that is still in the virtual NIC.
		_ = s.Conn.SetDeadline(time.Now().Add(time.Second))
		if s.CloseWrite() == nil {
			var discard [1]byte
			_, _ = s.Conn.Read(discard[:])
		}
		err = s.Conn.Close()
		s.transport.Close()
		s.bind.close()
	})
	return err
}

func (s *Session) CloseWrite() error { return s.Conn.(*gonet.TCPConn).CloseWrite() }

func (l *Listener) Accept(ctx context.Context) (*Session, error) {
	if !l.used.CompareAndSwap(false, true) {
		return nil, errors.New("invitation already used")
	}
	defer l.Close()
	deadline, cancel := context.WithDeadline(ctx, l.info.Expires)
	defer cancel()
	for {
		select {
		case <-deadline.Done():
			return nil, deadline.Err()
		case <-l.network.done:
			return nil, net.ErrClosed
		case p := <-l.network.incoming:
			if p.err != nil {
				return nil, p.err
			}
			if p.addr.IsValid() != l.info.Direct.IsValid() {
				continue
			}
			peer, ok := identify(l.params.Key, l.params.Allow, "join", l.address, p.data)
			if !ok || (!p.addr.IsValid() && p.peer != peer) {
				continue
			}
			ack := proof(l.params.Key, peer, "accept", l.address)
			b := &binding{routes: l.network, peer: peer, candidate: p.addr, replay: p.data, ack: ack, reached: make(chan struct{}, 1)}
			established, err := connect(deadline, l.params.Key, l.secret, l.info.Service, b, true)
			if err != nil {
				return nil, err
			}
			l.detached.Store(true)
			return established, nil
		}
	}
}

// Dial connects only when the requested service matches the invitation.
func Dial(ctx context.Context, address string, kind Service, options Options) (*Session, error) {
	info, secret, err := parseAddress(address)
	if err != nil {
		return nil, err
	}
	if info.Service != kind {
		return nil, errors.New("requested service differs from invitation")
	}
	if !time.Now().Before(info.Expires) {
		return nil, errors.New("invitation expired")
	}
	if !options.Allow.IsZero() && options.Allow != info.Public {
		return nil, errors.New("listener key does not match")
	}
	if options.Relay != "" && options.Relay != info.Relay {
		return nil, errors.New("relay differs from invitation")
	}
	if options.Key.IsZero() {
		options.Key = key.NewNode()
	}
	if options.Key.Public() == info.Public {
		return nil, errors.New("cannot pair an identity with itself")
	}
	ctx, cancel := context.WithDeadline(ctx, info.Expires)
	defer cancel()
	r, err := openRoutes(ctx, options.Key, options.Bind, info.Direct, info.Relay, options.RelayRoots)
	if err != nil {
		return nil, err
	}
	handedOff := false
	defer func() {
		if !handedOff {
			r.close()
		}
	}()
	hello := proof(options.Key, info.Public, "join", address)
	ticker := time.NewTicker(300 * time.Millisecond)
	defer ticker.Stop()
	if err := r.send(hello, info.Direct, info.Public); err != nil {
		return nil, err
	}
	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-r.done:
			return nil, net.ErrClosed
		case <-ticker.C:
			if err := r.send(hello, info.Direct, info.Public); err != nil {
				return nil, err
			}
		case p := <-r.incoming:
			if p.err != nil {
				return nil, p.err
			}
			if p.addr != info.Direct || (!p.addr.IsValid() && p.peer != info.Public) {
				continue
			}
			if _, ok := identify(options.Key, info.Public, "accept", address, p.data); !ok {
				continue
			}
			b := &binding{routes: r, peer: info.Public, candidate: info.Direct, reached: make(chan struct{}, 1)}
			s, err := connect(ctx, options.Key, secret, kind, b, false)
			if err == nil {
				handedOff = true
			}
			return s, err
		}
	}
}

func connect(ctx context.Context, priv key.NodePrivate, secret [32]byte, kind Service, b *binding, listening bool) (*Session, error) {
	label := netip.MustParseAddrPort("100.64.0.1:9554")
	if listening {
		label = netip.MustParseAddrPort("100.64.0.2:9554")
	}
	endpoint, err := conn.NewStdNetBind().ParseEndpoint(label.String())
	if err != nil {
		return nil, err
	}
	b.endpoint = endpoint
	b.direct.Store(b.relay == nil)
	t, err := openWithBind(priv, b.peer, 0, label, !listening, b, &secret)
	if err != nil {
		return nil, err
	}
	success := false
	defer func() {
		if !success {
			t.Close()
		}
	}()
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var c net.Conn
	if listening {
		listener, err := gonet.ListenTCP(t.stack, receiver, ipv4.ProtocolNumber)
		if err != nil {
			return nil, err
		}
		defer listener.Close()
		if err = b.send(b.ack, b.candidate, b.peer); err != nil {
			return nil, err
		}
		stop := context.AfterFunc(ctx, func() { listener.Close() })
		defer stop()
		c, err = listener.Accept()
		if err != nil {
			return nil, err
		}
	} else {
		c, err = gonet.DialContextTCP(ctx, t.stack, receiver, ipv4.ProtocolNumber)
		if err != nil {
			return nil, err
		}
	}
	defer func() {
		if !success {
			c.Close()
		}
	}()
	stop := context.AfterFunc(ctx, func() { c.Close() })
	defer stop()
	marker := []byte("pp1/" + kind)
	peerMarker, err := swap(c, marker)
	if err != nil {
		return nil, err
	}
	if !bytes.Equal(marker, peerMarker) {
		return nil, errors.New("WireGuard service mismatch")
	}
	if err = b.upgrade(c); err != nil {
		return nil, err
	}
	if err = ctx.Err(); err != nil {
		return nil, err
	}
	success = true
	return &Session{Conn: c, Peer: b.peer, Service: kind, transport: t, bind: b}, nil
}
