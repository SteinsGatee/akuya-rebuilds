// The original explicit-public-key commands remain available for scripted transfers.
package pipe

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"net/netip"
	"os"
	"strings"
	"time"

	"gvisor.dev/gvisor/pkg/tcpip/adapters/gonet"
	"gvisor.dev/gvisor/pkg/tcpip/network/ipv4"
	"tailscale.com/types/key"
)

const help = `paperpipe keygen KEYFILE
paperpipe receive -key KEYFILE -peer PUBLICKEY -from IP:4849 > output
paperpipe send -key KEYFILE -peer PUBLICKEY -to IP:4848 < input
For DERP, replace -from or -to with -relay https://your-host/derp on both ends.`

func keygen(path string) error {
	k := key.NewNode()
	data, err := k.MarshalText()
	if err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, err = f.Write(append(data, '\n'))
	cerr := f.Close()
	if err != nil {
		return err
	}
	if cerr != nil {
		return cerr
	}
	fmt.Println(k.Public().String())
	return nil
}

func Fixed(args []string) error {
	if len(args) == 2 && args[0] == "keygen" {
		return keygen(args[1])
	}
	if len(args) == 0 || (args[0] != "receive" && args[0] != "send") {
		return errors.New(help)
	}
	flags := flag.NewFlagSet(args[0], flag.ContinueOnError)
	identity := flags.String("key", "", "local private key file")
	peerText := flags.String("peer", "", "other computer's public nodekey")
	relay := flags.String("relay", "", "HTTPS DERP URL instead of a peer address")
	var to string
	var port int
	if args[0] == "receive" {
		flags.IntVar(&port, "port", 4848, "UDP listen port")
		flags.StringVar(&to, "from", "", "sender IP:port")
	} else {
		flags.IntVar(&port, "port", 4849, "UDP source port")
		flags.StringVar(&to, "to", "", "receiver IP:port")
	}
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	if flags.NArg() != 0 || *identity == "" || *peerText == "" {
		return errors.New(help)
	}
	data, err := os.ReadFile(*identity)
	if err != nil {
		return err
	}
	var priv key.NodePrivate
	var peer key.NodePublic
	if priv.UnmarshalText([]byte(strings.TrimSpace(string(data)))) != nil {
		return errors.New("invalid private key file")
	}
	if peer.UnmarshalText([]byte(*peerText)) != nil {
		return errors.New("invalid public nodekey")
	}
	sending := args[0] == "send"
	var t *tunnel
	if *relay != "" {
		if to != "" || flags.Lookup("port").Value.String() != flags.Lookup("port").DefValue {
			return errors.New("use one transport: DERP or direct UDP")
		}
		t, err = relayTunnel(priv, peer, *relay, sending)
	} else {
		remote, parseErr := netip.ParseAddrPort(to)
		if parseErr != nil || remote.Port() == 0 || port < 1 {
			return errors.New("expected peer IP:PORT and local port")
		}
		t, err = openTunnel(priv, peer, port, remote, sending)
	}
	if err != nil {
		return err
	}
	defer t.Close()
	if sending {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		c, err := gonet.DialContextTCP(ctx, t.stack, receiver, ipv4.ProtocolNumber)
		if err != nil {
			return err
		}
		defer c.Close()
		return Transmit(c, os.Stdin)
	}
	listener, err := gonet.ListenTCP(t.stack, receiver, ipv4.ProtocolNumber)
	if err != nil {
		return err
	}
	defer listener.Close()
	if *relay != "" {
		fmt.Fprintln(os.Stderr, "connected to DERP, waiting for peer")
	} else {
		actual, err := t.Port()
		if err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "listening on UDP %d\n", actual)
	}
	c, err := listener.Accept()
	if err != nil {
		return err
	}
	defer c.Close()
	return Receive(c, os.Stdout)
}
