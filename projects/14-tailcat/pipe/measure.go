package pipe

import (
	"encoding/binary"
	"errors"
	"io"
	"math"
	"time"
)

// Direction is relative to the dialing side.
type Direction byte

const (
	Upload        Direction = 1
	Download      Direction = 2
	Bidirectional Direction = 3
)

type Report struct {
	Path         string  `json:"path"`
	Samples      int     `json:"samples,omitempty"`
	MinMS        float64 `json:"min_ms,omitempty"`
	MeanMS       float64 `json:"mean_ms,omitempty"`
	MaxMS        float64 `json:"max_ms,omitempty"`
	Sent         int64   `json:"sent_bytes"`
	Received     int64   `json:"received_bytes"`
	Seconds      float64 `json:"seconds,omitempty"`
	SentMbps     float64 `json:"sent_mbps,omitempty"`
	ReceivedMbps float64 `json:"received_mbps,omitempty"`
}

type zeroes struct{}

func (zeroes) Read(p []byte) (int, error) { clear(p); return len(p), nil }

func load(c *Session, send, receive int64, out *Report) error {
	start := time.Now()
	tx, rx, err := Duplex(c, io.LimitReader(zeroes{}, send), io.Discard)
	if err != nil {
		return err
	}
	if tx != send || rx != receive {
		return errors.New("benchmark byte count mismatch")
	}
	out.Sent = tx
	out.Received = rx
	out.Seconds = time.Since(start).Seconds()
	out.SentMbps = float64(tx) * 8 / 1e6 / out.Seconds
	out.ReceivedMbps = float64(rx) * 8 / 1e6 / out.Seconds
	return nil
}

func testSizes(service Service, path string, direction Direction, n int64, count int) (int64, int64, error) {
	if count < 1 || count > 100 {
		return 0, 0, errors.New("expected 1..100 pings")
	}
	if service == Ping && n == 0 {
		return 0, 0, nil
	}
	if service != Perf || n < 1 || direction < Upload || direction > Bidirectional {
		return 0, 0, errors.New("invalid performance test")
	}
	if path == "derp" {
		return 0, 0, errors.New("throughput tests require a confirmed direct link")
	}
	var tx, rx int64
	if direction&Upload != 0 {
		tx = n
	}
	if direction&Download != 0 {
		rx = n
	}
	return tx, rx, nil
}

// Measure pings the peer, then transfers the requested number of bytes on an
// explicitly authorized, direct performance session. Ping sessions use n=0.
func Measure(c *Session, count int, n int64, direction Direction) (Report, error) {
	out := Report{Path: c.Path(), Samples: count, MinMS: math.MaxFloat64}
	tx, rx, err := testSizes(c.Service, out.Path, direction, n, count)
	if err != nil {
		return out, err
	}
	var header [10]byte
	header[0] = byte(count)
	header[1] = byte(direction)
	binary.BigEndian.PutUint64(header[2:], uint64(n))
	if _, err = c.Write(header[:]); err != nil {
		return out, err
	}
	for i := 0; i < count; i++ {
		stamp := time.Now()
		if _, err = c.Write([]byte{byte(i)}); err != nil {
			return out, err
		}
		var reply [1]byte
		if _, err = io.ReadFull(c, reply[:]); err != nil {
			return out, err
		}
		if int(reply[0]) != i {
			return out, errors.New("invalid pong")
		}
		ms := float64(time.Since(stamp)) / 1e6
		out.MinMS = min(out.MinMS, ms)
		out.MaxMS = max(out.MaxMS, ms)
		out.MeanMS += ms / float64(count)
	}
	if c.Service == Perf {
		err = load(c, tx, rx, &out)
	} else {
		_, err = c.Write([]byte{0xff})
	}
	return out, err
}

// AnswerMeasurements is the listener's matching side of Measure.
func AnswerMeasurements(c *Session, limit int64) (Report, error) {
	out := Report{Path: c.Path()}
	var header [10]byte
	if _, err := io.ReadFull(c, header[:]); err != nil {
		return out, err
	}
	count, n := int(header[0]), int64(binary.BigEndian.Uint64(header[2:]))
	tx, rx, err := testSizes(c.Service, out.Path, Direction(header[1]), n, count)
	if err != nil {
		return out, err
	}
	if n > limit {
		return out, errors.New("benchmark exceeds receiver limit")
	}
	for i := 0; i < count; i++ {
		var b [1]byte
		if _, err = io.ReadFull(c, b[:]); err != nil {
			return out, err
		}
		if int(b[0]) != i {
			return out, errors.New("unexpected ping")
		}
		if _, err = c.Write(b[:]); err != nil {
			return out, err
		}
	}
	if c.Service == Perf {
		err = load(c, rx, tx, &out)
	} else {
		var end [1]byte
		if _, err = io.ReadFull(c, end[:]); err == nil && end[0] != 0xff {
			err = errors.New("unfinished pings")
		}
	}
	return out, err
}
