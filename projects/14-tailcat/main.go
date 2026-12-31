// Command paperpipe pairs two users for streams, files or measurements.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net/netip"
	"os"
	"os/signal"
	"strings"
	"time"

	"github.com/SteinsGatee/akuya-rebuilds/projects/14-tailcat/pipe"
	qrcode "github.com/skip2/go-qrcode"
	"tailscale.com/types/key"
)

const usage = `paperpipe listen | dial ADDRESS              one-way stdin/stdout
paperpipe chat [ADDRESS]                     simultaneous stdin/stdout
paperpipe recv DIR | cp PATH ADDRESS:        private inbox
paperpipe offer PATH | cp ADDRESS: DIR       read-only delivery
paperpipe ls ADDRESS | cp ADDRESS:NAME DIR   catalog or select one item
paperpipe serve ping | ping ADDRESS          round-trip latency
paperpipe serve perf | perf ADDRESS          throughput on a direct link
paperpipe inspect ADDRESS                    inspect without dialing
paperpipe keygen KEYFILE | pub KEYFILE       reusable key identity
paperpipe send | receive                     original pinned stream commands
Give flags before positional arguments. Use -h after a command to list its flags.`

type operation struct {
	service pipe.Service
	target  string
	path    string
	item    string
	send    bool
}

func action(name string, args []string) (operation, error) {
	switch name {
	case "listen":
		if len(args) == 0 {
			return operation{service: pipe.Stream}, nil
		}
	case "dial":
		if len(args) == 1 && args[0] != "" {
			return operation{service: pipe.Stream, target: args[0], send: true}, nil
		}
	case "chat":
		if len(args) == 0 {
			return operation{service: pipe.Chat}, nil
		}
		if len(args) == 1 && args[0] != "" {
			return operation{service: pipe.Chat, target: args[0]}, nil
		}
	case "recv", "offer":
		if len(args) == 1 && args[0] != "" {
			if name == "offer" {
				return operation{service: pipe.Offer, path: args[0], send: true}, nil
			}
			return operation{service: pipe.Drop, path: args[0]}, nil
		}
	case "ls":
		if len(args) == 1 && args[0] != "" {
			return operation{service: pipe.Offer, target: args[0]}, nil
		}
	case "cp":
		if len(args) == 2 && args[0] != "" && args[1] != "" {
			if i := strings.LastIndexByte(args[0], ':'); i > 0 && i < len(args[0])-1 &&
				(strings.HasPrefix(args[0], "pp1_") || strings.HasPrefix(args[0], "@")) {
				return operation{service: pipe.Offer, target: args[0][:i], item: args[0][i+1:], path: args[1]}, nil
			}
			src, from := strings.CutSuffix(args[0], ":")
			dst, to := strings.CutSuffix(args[1], ":")
			if from && !to && src != "" {
				return operation{service: pipe.Offer, target: src, path: dst}, nil
			}
			if !from && to && dst != "" {
				return operation{service: pipe.Drop, target: dst, path: src, send: true}, nil
			}
		}
	case "serve":
		if len(args) == 1 && (args[0] == "ping" || args[0] == "perf") {
			return operation{service: pipe.Service(args[0])}, nil
		}
	case "ping", "perf":
		if len(args) == 1 && args[0] != "" {
			return operation{service: pipe.Service(name), target: args[0]}, nil
		}
	}
	return operation{}, errors.New(usage)
}

func qr(address, path string, terminal bool) error {
	code, err := qrcode.New(address, qrcode.Medium)
	if err != nil {
		return err
	}
	if path != "" {
		file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		err = code.Write(512, file)
		closeErr := file.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
	}
	if terminal {
		fmt.Fprintln(os.Stderr, code.ToSmallString(false))
	}
	return nil
}

func readAddress(s string) (string, error) {
	if name, ok := strings.CutPrefix(s, "@"); ok {
		raw, err := os.ReadFile(name)
		if err != nil {
			return "", err
		}
		return strings.TrimSpace(string(raw)), nil
	}
	return s, nil
}

func run(ctx context.Context, args []string) error {
	if len(args) == 0 || args[0] == "help" || args[0] == "--help" {
		fmt.Println(usage)
		return nil
	}
	name := args[0]
	if name == "keygen" || name == "send" || name == "receive" {
		return pipe.Fixed(args)
	}
	if name == "pub" && len(args) == 2 {
		local, err := pipe.ReadKey(args[1])
		if err != nil {
			return err
		}
		fmt.Println(local.Public().String())
		return nil
	}
	if name == "inspect" && len(args) == 2 {
		text, err := readAddress(args[1])
		if err != nil {
			return err
		}
		info, err := pipe.Inspect(text)
		if err != nil {
			return err
		}
		return json.NewEncoder(os.Stdout).Encode(info)
	}
	flags := flag.NewFlagSet(name, flag.ContinueOnError)
	bind := flags.String("bind", "", "local UDP IP:port, including :0 for an ephemeral port")
	relay := flags.String("relay", "", "authorized HTTPS DERP URL")
	identity := flags.String("key", "", "local key file (default ephemeral)")
	allow := flags.String("allow", "", "pin the peer to this public nodekey")
	ttl := flags.Duration("ttl", 5*time.Minute, "single-use invitation lifetime")
	showQR := flags.Bool("qr", false, "print invitation QR on stderr")
	codeFile := flags.String("qr-file", "", "create a private QR PNG, refusing to overwrite")
	fileAddr := flags.String("address-file", "", "save the invitation to a new private file")
	maxBytes := flags.Int64("max-bytes", 0, "incoming file byte limit (zero: no limit); benchmark default 64 MiB")
	progress := flags.Bool("progress", false, "print payload progress on stderr")
	count := flags.Int("count", 5, "number of latency probes")
	amount := flags.Int64("bytes", 8<<20, "benchmark bytes per direction")
	reverse := flags.Bool("reverse", false, "benchmark from listener to client")
	bidir := flags.Bool("bidir", false, "benchmark both directions simultaneously")
	jsonOut := flags.Bool("json", false, "print measurements as JSON")
	if err := flags.Parse(args[1:]); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	op, err := action(name, flags.Args())
	if err != nil {
		return err
	}
	if *reverse && *bidir {
		return errors.New("choose -reverse or -bidir")
	}
	if *maxBytes < 0 {
		return errors.New("negative byte limit")
	}
	opts := pipe.Options{Relay: *relay, Lifetime: *ttl}
	if *identity != "" {
		opts.Key, err = pipe.ReadKey(*identity)
		if err != nil {
			return err
		}
	}
	if *allow != "" {
		var pub key.NodePublic
		if err := pub.UnmarshalText([]byte(*allow)); err != nil || pub.IsZero() {
			return errors.New("invalid allowed public key")
		}
		opts.Allow = pub
	}
	if *bind != "" {
		opts.Bind, err = netip.ParseAddrPort(*bind)
		if err != nil {
			return err
		}
	}
	if op.path != "" {
		info, err := os.Lstat(op.path)
		if err != nil {
			return err
		}
		if op.send && !info.Mode().IsRegular() && !info.IsDir() {
			return errors.New("choose a regular file or directory")
		}
		if !op.send && !info.IsDir() {
			return errors.New("destination must be an existing directory")
		}
	}
	var session *pipe.Session
	if op.target == "" {
		listener, err := pipe.Listen(ctx, op.service, opts)
		if err != nil {
			return err
		}
		defer listener.Close()
		address := listener.Address()
		if *fileAddr != "" {
			f, e := os.OpenFile(*fileAddr, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
			if e != nil {
				return e
			}
			_, e = fmt.Fprintln(f, address)
			closeErr := f.Close()
			if e != nil {
				return e
			}
			if closeErr != nil {
				return closeErr
			}
		} else {
			fmt.Fprintln(os.Stderr, address)
		}
		if *showQR || *codeFile != "" {
			if err := qr(address, *codeFile, *showQR); err != nil {
				return err
			}
		}
		session, err = listener.Accept(ctx)
		if err != nil {
			return err
		}
	} else {
		address, e := readAddress(op.target)
		if e != nil {
			return e
		}
		connect, cancel := context.WithTimeout(ctx, 15*time.Second)
		session, err = pipe.Dial(connect, address, op.service, opts)
		cancel()
		if err != nil {
			return err
		}
	}
	defer session.Close()
	stop := context.AfterFunc(ctx, func() {
		if op.service == pipe.Chat || (op.service == pipe.Stream && op.send) {
			_ = os.Stdin.Close()
		}
		session.Close()
	})
	defer stop()
	fmt.Fprintf(os.Stderr, "peer=%s path=%s service=%s\n", session.Peer.ShortString(), session.Path(), session.Service)
	switch op.service {
	case pipe.Stream:
		if op.send {
			return pipe.Transmit(session, os.Stdin)
		}
		return pipe.Receive(session, os.Stdout)
	case pipe.Chat:
		_, _, err = pipe.Duplex(session, os.Stdin, os.Stdout)
		return err
	case pipe.Drop, pipe.Offer:
		var last time.Time
		var callback func(pipe.Progress)
		if *progress {
			callback = func(p pipe.Progress) {
				if p.Bytes == p.Total || time.Since(last) > 500*time.Millisecond {
					last = time.Now()
					fmt.Fprintf(os.Stderr, "%d/%d bytes  %q\n", p.Bytes, p.Total, p.File)
				}
			}
		}
		if op.send {
			return pipe.SendFiles(session, op.path, callback)
		}
		if name == "ls" || op.item != "" {
			offer, err := pipe.OpenOffer(session)
			if err != nil {
				return err
			}
			defer offer.Close()
			if name == "ls" {
				items := offer.Entries()
				if err := offer.Close(); err != nil {
					return err
				}
				if *jsonOut {
					return json.NewEncoder(os.Stdout).Encode(items)
				}
				for _, entry := range items {
					kind := "file"
					if entry.Dir {
						kind = "dir "
					}
					fmt.Printf("%s %12d  %q\n", kind, entry.Size, entry.Name)
				}
				return nil
			}
			path, err := offer.Download(op.item, op.path, *maxBytes, callback)
			if path != "" {
				fmt.Println(path)
			}
			return err
		}
		path, err := pipe.ReceiveFiles(session, op.path, *maxBytes, callback)
		if path != "" {
			fmt.Println(path)
		}
		return err
	case pipe.Perf, pipe.Ping:
		session.SetDeadline(time.Now().Add(2 * time.Minute))
		var result pipe.Report
		if op.target == "" {
			if *maxBytes == 0 {
				*maxBytes = 64 << 20
			}
			result, err = pipe.AnswerMeasurements(session, *maxBytes)
		} else {
			if op.service == pipe.Ping {
				*amount = 0
			}
			direction := pipe.Upload
			if *reverse {
				direction = pipe.Download
			}
			if *bidir {
				direction = pipe.Bidirectional
			}
			result, err = pipe.Measure(session, *count, *amount, direction)
		}
		if err != nil {
			return err
		}
		if *jsonOut {
			return json.NewEncoder(os.Stdout).Encode(result)
		}
		if result.Samples > 0 {
			fmt.Printf("%s  %d RTTs  min %.3f / mean %.3f / max %.3f ms\n", result.Path, result.Samples, result.MinMS, result.MeanMS, result.MaxMS)
		}
		if result.Seconds > 0 {
			fmt.Printf("sent %d bytes %.2f Mbit/s, received %d bytes %.2f Mbit/s in %.3f s\n",
				result.Sent, result.SentMbps, result.Received, result.ReceivedMbps, result.Seconds)
		}
	}
	return nil
}
func main() {
	ctx := context.Background()
	if len(os.Args) > 1 && os.Args[1] != "send" && os.Args[1] != "receive" {
		var cancel context.CancelFunc
		ctx, cancel = signal.NotifyContext(ctx, os.Interrupt)
		defer cancel()
	}
	if err := run(ctx, os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
