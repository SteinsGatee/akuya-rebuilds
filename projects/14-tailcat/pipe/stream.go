package pipe

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"time"
)

func sendChunks(w io.Writer, input io.Reader) (int64, error) {
	var total int64
	buffer := make([]byte, 65535)
	for {
		n, err := input.Read(buffer[2:])
		if n > 0 {
			binary.BigEndian.PutUint16(buffer, uint16(n))
			if _, e := w.Write(buffer[:n+2]); e != nil {
				return total, e
			}
			total += int64(n)
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return total, err
		}
	}
	_, err := w.Write([]byte{0, 0})
	return total, err
}

func readChunks(r io.Reader, dest io.Writer) (int64, error) {
	var total int64
	var head [2]byte
	for {
		if _, err := io.ReadFull(r, head[:]); err != nil {
			return total, fmt.Errorf("unfinished stream: %w", err)
		}
		n := int64(binary.BigEndian.Uint16(head[:]))
		if n == 0 {
			return total, nil
		}
		sent, err := io.CopyN(dest, r, n)
		total += sent
		if err != nil {
			return total, err
		}
	}
}

func receipt(total int64) string { return fmt.Sprintf("OK %d\n", total) }
func checkReceipt(input io.Reader, total int64) error {
	expected := receipt(total)
	buf := make([]byte, len(expected))
	if _, err := io.ReadFull(input, buf); err != nil {
		return err
	}
	if string(buf) != expected {
		return errors.New("receiver did not confirm the transfer")
	}
	return nil
}

// Transmit ends a framed stream and verifies the byte count accepted by its peer.
func Transmit(c net.Conn, input io.Reader) error {
	n, err := sendChunks(c, input)
	if err != nil {
		return err
	}
	return checkReceipt(c, n)
}

// Receive confirms delivery only after dest accepted every byte.
func Receive(c net.Conn, dest io.Writer) error {
	input := bufio.NewReaderSize(c, 64*1024)
	total, err := readChunks(input, dest)
	if err != nil {
		return err
	}
	if _, err := io.WriteString(c, receipt(total)); err != nil {
		return err
	}
	// Keep the process-local network alive until the sender reads its receipt.
	if err := c.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		return err
	}
	_, err = input.ReadByte()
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

// Duplex forwards both directions concurrently. Finishing one input does not
// truncate the reverse stream. Both sides verify a receipt before returning.
func Duplex(c net.Conn, input io.Reader, dest io.Writer) (sent, received int64, err error) {
	type result struct {
		n   int64
		err error
	}
	done := make(chan result, 1)
	go func() {
		n, e := sendChunks(c, input)
		if e != nil {
			_ = c.Close()
		}
		done <- result{n, e}
	}()
	r := bufio.NewReaderSize(c, 64*1024)
	received, err = readChunks(r, dest)
	if err != nil {
		_ = c.Close()
		return
	}
	resultSend := <-done
	sent, err = resultSend.n, resultSend.err
	if err != nil {
		return
	}
	ack := make(chan error, 1)
	go func(n int64) { _, e := io.WriteString(c, receipt(n)); ack <- e }(received)
	if err = checkReceipt(r, sent); err != nil {
		_ = c.Close()
		return
	}
	err = <-ack
	return
}
