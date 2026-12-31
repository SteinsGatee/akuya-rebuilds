// Command paperpipe transfers one stream between two explicitly paired peers.
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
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

// An empty chunk ends a stream. Unlike EOF alone it can't silently turn a
// dropped link into apparent success. A receiver acknowledges the byte count
// only after the local writer has accepted every byte.
func transmit(c net.Conn, input io.Reader) error {
	buf := make([]byte, 65535)
	var total int64
	for {
		n, err := input.Read(buf[2:])
		if n > 0 {
			buf[0], buf[1] = byte(n>>8), byte(n)
			if _, e := c.Write(buf[:2+n]); e != nil {
				return e
			}
			total += int64(n)
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
	}
	if _, err := c.Write([]byte{0, 0}); err != nil {
		return err
	}
	ack, err := bufio.NewReader(io.LimitReader(c, 32)).ReadString('\n')
	if err != nil {
		return err
	}
	if ack != fmt.Sprintf("OK %d\n", total) {
		return errors.New("receiver did not confirm the transfer")
	}
	return nil
}

func receive(c net.Conn, dest io.Writer) error {
	var total int64
	header := make([]byte, 2)
	input := bufio.NewReaderSize(c, 64*1024)
	for {
		if _, err := io.ReadFull(input, header); err != nil {
			return fmt.Errorf("unfinished stream: %w", err)
		}
		n := int64(header[0])<<8 | int64(header[1])
		if n == 0 {
			break
		}
		if _, err := io.CopyN(dest, input, n); err != nil {
			return err
		}
		total += n
	}
	if _, err := fmt.Fprintf(c, "OK %d\n", total); err != nil {
		return err
	}
	// Keep the in-process network alive until the peer has read the receipt.
	// A sender that has exited may have torn down its TCP stack before FIN.
	if err := c.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		return err
	}
	_, err := input.ReadByte()
	if err == nil {
		return errors.New("extra data after end of stream")
	}
	if errors.Is(err, io.EOF) || errors.Is(err, os.ErrDeadlineExceeded) {
		return nil
	}
	if e, ok := err.(net.Error); ok && e.Timeout() {
		return nil
	}
	return err
}

func run(args []string) error {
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
		return transmit(c, os.Stdin)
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
	return receive(c, os.Stdout)
}
func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
