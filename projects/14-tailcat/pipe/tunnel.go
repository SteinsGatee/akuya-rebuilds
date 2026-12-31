package pipe

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/netip"
	"os"
	"strconv"
	"strings"

	"github.com/tailscale/wireguard-go/conn"
	"github.com/tailscale/wireguard-go/device"
	"github.com/tailscale/wireguard-go/tun"
	"gvisor.dev/gvisor/pkg/buffer"
	"gvisor.dev/gvisor/pkg/tcpip"
	"gvisor.dev/gvisor/pkg/tcpip/header"
	"gvisor.dev/gvisor/pkg/tcpip/link/channel"
	"gvisor.dev/gvisor/pkg/tcpip/network/ipv4"
	"gvisor.dev/gvisor/pkg/tcpip/stack"
	"gvisor.dev/gvisor/pkg/tcpip/transport/tcp"
	"tailscale.com/types/key"
)

// This NIC exists only inside this process. Its only route is to the other
// endpoint of a two-host subnet; nothing is registered with the host OS.
type nic struct {
	link   *channel.Endpoint
	events chan tun.Event
	ctx    context.Context
	stop   context.CancelFunc
}

const mtu = 1280

func (n *nic) File() *os.File           { return nil }
func (n *nic) Name() (string, error)    { return "paper-pipe", nil }
func (n *nic) MTU() (int, error)        { return mtu, nil }
func (n *nic) BatchSize() int           { return 1 }
func (n *nic) Events() <-chan tun.Event { return n.events }
func (n *nic) Close() error {
	n.stop()
	close(n.events)
	return nil
}

func (n *nic) Read(slab []byte, slots []tun.ReadPacket) (int, error) {
	p := n.link.ReadContext(n.ctx)
	if p == nil {
		return 0, os.ErrClosed
	}
	defer p.DecRef()
	view := p.ToView()
	defer view.Release()
	const offset = tun.ReadPacketSpacing
	if len(slab) < view.Size()+2*offset || len(slots) == 0 {
		return 0, io.ErrShortBuffer
	}
	slots[0] = tun.ReadPacket{Offset: offset, Size: copy(slab[offset:], view.AsSlice())}
	return 1, nil
}

func (n *nic) Write(batch [][]byte, offset int) (int, error) {
	for i, b := range batch {
		if len(b) <= offset || b[offset]>>4 != 4 {
			return i, errors.New("expected IPv4")
		}
		// The WireGuard receive buffers are reused as soon as Write returns.
		p := stack.NewPacketBuffer(stack.PacketBufferOptions{
			Payload: buffer.MakeWithData(append([]byte(nil), b[offset:]...))})
		n.link.InjectInbound(ipv4.ProtocolNumber, p)
		p.DecRef()
	}
	return len(batch), nil
}

var receiver = tcpip.FullAddress{NIC: 1, Addr: tcpip.AddrFrom4([4]byte{100, 64, 0, 1}), Port: 9554}
var sender = tcpip.FullAddress{NIC: 1, Addr: tcpip.AddrFrom4([4]byte{100, 64, 0, 2})}

type tunnel struct {
	stack *stack.Stack
	wg    *device.Device
}

func (t *tunnel) Close() {
	t.wg.Close()
	t.stack.Destroy()
}

func (t *tunnel) Port() (int, error) {
	config, err := t.wg.IpcGet()
	if err != nil {
		return 0, err
	}
	for line := range strings.SplitSeq(config, "\n") {
		if port, ok := strings.CutPrefix(line, "listen_port="); ok {
			return strconv.Atoi(port)
		}
	}
	return 0, errors.New("no listen port")
}

func openTunnel(priv key.NodePrivate, peer key.NodePublic, port int, to netip.AddrPort, sending bool) (*tunnel, error) {
	return openWithBind(priv, peer, port, to, sending, conn.NewDefaultBind(), nil)
}

func openWithBind(priv key.NodePrivate, peer key.NodePublic, port int, to netip.AddrPort, sending bool, transport conn.Bind, psk *[32]byte) (*tunnel, error) {
	if priv.IsZero() || peer.IsZero() || priv.Public() == peer || port < 0 || port > 65535 {
		return nil, errors.New("invalid identity, peer or port")
	}
	local, remote := receiver, sender
	if sending {
		local, remote = sender, receiver
	}
	ctx, stop := context.WithCancel(context.Background())
	n := &nic{link: channel.New(512, mtu, ""), events: make(chan tun.Event), ctx: ctx, stop: stop}
	s := stack.New(stack.Options{
		NetworkProtocols:   []stack.NetworkProtocolFactory{ipv4.NewProtocol},
		TransportProtocols: []stack.TransportProtocolFactory{tcp.NewProtocol},
	})
	fail := func(err tcpip.Error) (*tunnel, error) { stop(); s.Destroy(); return nil, errors.New(err.String()) }
	// Direct loopback has no physical link to pace it. A megabyte-sized TCP
	// write queue can overrun the local UDP socket before its reader runs.
	// Only bound local transfers. Remote and relayed paths need window growth.
	localUDP := to.Addr().IsLoopback()
	if b, ok := transport.(*binding); ok {
		// Invited sessions use a virtual address for the WireGuard label.
		localUDP = b.relay == nil && b.candidate.Addr().IsLoopback()
	}
	if localUDP {
		window := tcpip.TCPSendBufferSizeRangeOption{
			Min: tcp.MinBufferSize, Default: 64 << 10, Max: 64 << 10,
		}
		if err := s.SetTransportProtocolOption(tcp.ProtocolNumber, &window); err != nil {
			return fail(err)
		}
	}
	if err := s.CreateNIC(1, n.link); err != nil {
		return fail(err)
	}
	addr := tcpip.ProtocolAddress{Protocol: ipv4.ProtocolNumber, AddressWithPrefix: local.Addr.WithPrefix()}
	if err := s.AddProtocolAddress(1, addr, stack.AddressProperties{}); err != nil {
		return fail(err)
	}
	s.SetRouteTable([]tcpip.Route{{Destination: header.IPv4EmptySubnet, NIC: 1}})
	dev := device.NewDevice(n, transport, device.NewLogger(device.LogLevelSilent, ""))
	t := &tunnel{s, dev}
	config := fmt.Sprintf("private_key=%s\nlisten_port=%d\npublic_key=%s\nallowed_ip=%s/32\n",
		priv.UntypedHexString(), port, peer.UntypedHexString(), remote.Addr.String())
	if psk != nil {
		config += fmt.Sprintf("preshared_key=%x\n", psk[:])
	}
	if to.IsValid() {
		config += "endpoint=" + to.String() + "\n"
	}
	if err := dev.IpcSet(config); err != nil {
		t.Close()
		return nil, err
	}
	if err := dev.Up(); err != nil {
		t.Close()
		return nil, err
	}
	return t, nil
}

// The Tailscale fork pins a peer endpoint. A process can use an ephemeral
// listening port and tell its peer the address before dialing.
func (t *tunnel) pin(peer key.NodePublic, to netip.AddrPort) error {
	return t.wg.IpcSet("public_key=" + peer.UntypedHexString() + "\nendpoint=" + to.String() + "\n")
}
