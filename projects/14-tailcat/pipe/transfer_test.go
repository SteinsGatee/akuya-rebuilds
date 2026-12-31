package pipe

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestDuplex(t *testing.T) {
	a, b := net.Pipe()
	defer a.Close()
	defer b.Close()
	_ = a.SetDeadline(time.Now().Add(3 * time.Second))
	_ = b.SetDeadline(time.Now().Add(3 * time.Second))
	first, second := bytes.Repeat([]byte("blue"), 120000), bytes.Repeat([]byte("orange"), 56000)
	var toA, toB bytes.Buffer
	done := make(chan error, 1)
	go func() { _, _, e := Duplex(a, bytes.NewReader(first), &toA); done <- e }()
	tx, rx, e := Duplex(b, bytes.NewReader(second), &toB)
	if e != nil {
		t.Fatal(e)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if tx != int64(len(second)) || rx != int64(len(first)) || !bytes.Equal(toA.Bytes(), second) || !bytes.Equal(toB.Bytes(), first) {
		t.Fatal("duplex mismatch")
	}
}

func TestFiles(t *testing.T) {
	base := t.TempDir()
	src := filepath.Join(base, "folder")
	if err := os.MkdirAll(filepath.Join(src, "empty"), 0700); err != nil {
		t.Fatal(err)
	}
	input := bytes.Repeat([]byte("wet pavement\x00"), 65537)
	if err := os.WriteFile(filepath.Join(src, "雪.bin"), input, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "zero"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	a, b := paired(t, Drop, Options{}, Options{})
	done := make(chan error, 1)
	var last Progress
	var reports int
	go func() { done <- SendFiles(b, src, nil) }()
	saved, err := ReceiveFiles(a, base, int64(len(input)), func(p Progress) {
		if p.Bytes < last.Bytes || p.Total != int64(len(input)) {
			t.Error("progress reversed or wrong total")
		}
		last = p
		reports++
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if saved == src || reports < 2 || last.Bytes != last.Total {
		t.Fatal("missing progress or original replaced")
	}
	received, err := os.ReadFile(filepath.Join(saved, "雪.bin"))
	if err != nil || !bytes.Equal(input, received) {
		t.Fatal("changed contents", err)
	}
	if info, err := os.Stat(filepath.Join(saved, "empty")); err != nil || !info.IsDir() {
		t.Fatal("lost empty directory", err)
	}
	if data, err := os.ReadFile(filepath.Join(saved, "zero")); err != nil || len(data) != 0 {
		t.Fatal("lost empty file", err)
	}
}

func TestManifestBoundaries(t *testing.T) {
	for _, bad := range [][]Entry{
		{{Name: "../outside"}}, {{Name: "/var/tmp/file"}}, {{Name: "x\\y"}}, {{Name: "C:/a"}},
		{{Name: "x", Size: -1}}, {{Name: "x", Dir: true, Size: 2}}, {{Name: "x"}, {Name: "x"}},
		{{Name: "x"}, {Name: "x/y"}}, {{Name: "tree", Dir: true}, {Name: "other/file"}},
	} {
		if _, err := validateManifest(bad); err == nil {
			t.Fatalf("accepted bad list: %v", bad)
		}
	}
	base := t.TempDir()
	for _, limit := range []int64{5, 0} {
		a, b := net.Pipe()
		done := make(chan error, 1)
		go func() {
			defer b.Close()
			_, err := ReceiveFiles(b, base, limit, nil)
			done <- err
		}()
		header, _ := json.Marshal([]Entry{{Name: "one", Size: 120}})
		if err := manifest(a, header); err != nil {
			t.Fatal(err)
		}
		if limit == 0 {
			var ok [1]byte
			if _, err := io.ReadFull(a, ok[:]); err != nil {
				t.Fatal(err)
			}
			_, _ = a.Write([]byte("short"))
		}
		a.Close()
		if err := <-done; err == nil {
			t.Fatal("unexpected success")
		}
		entries, err := os.ReadDir(base)
		if err != nil || len(entries) > 0 {
			t.Fatal("partial files left behind", entries, err)
		}
	}
	if err := os.Symlink(base, filepath.Join(base, "link")); err != nil {
		t.Skip(err)
	}
	root, err := os.OpenRoot(base)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	if _, err := scan(root, "link"); err == nil {
		t.Fatal("a symlink was followed")
	}
}

func TestMeasurements(t *testing.T) {
	for _, direction := range []Direction{Upload, Download, Bidirectional} {
		t.Run(map[Direction]string{Upload: "upload", Download: "download", Bidirectional: "both"}[direction], func(t *testing.T) {
			server, client := paired(t, Perf, Options{}, Options{})
			result := make(chan Report, 1)
			go func() {
				m, err := AnswerMeasurements(server, 1<<20)
				if err != nil {
					t.Error(err)
				}
				result <- m
			}()
			answer, err := Measure(client, 5, 1<<20, direction)
			if err != nil {
				t.Fatal(err)
			}
			other := <-result
			if answer.Sent != other.Received || answer.Received != other.Sent || answer.Samples != 5 ||
				answer.MeanMS <= 0 || answer.MeanMS < answer.MinMS || answer.MeanMS > answer.MaxMS ||
				answer.SentMbps+answer.ReceivedMbps <= 0 {
				t.Fatalf("%+v vs %+v", answer, other)
			}
		})
	}
	if _, _, err := testSizes(Perf, "derp", Upload, 1, 5); err == nil {
		t.Fatal("relay throughput policy ignored")
	}
}

func TestListenerCancellation(t *testing.T) {
	l, err := Listen(t.Context(), Chat, Options{})
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, e := l.Accept(ctx); !errors.Is(e, context.Canceled) {
		t.Fatal(e)
	}
}

func TestCatalogSelectDirectory(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "tree")
	if err := os.MkdirAll(filepath.Join(src, "one"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "unwanted"), []byte("no"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "one", "hello"), []byte("yes"), 0600); err != nil {
		t.Fatal(err)
	}
	a, b := paired(t, Offer, Options{}, Options{})
	done := make(chan error, 1)
	go func() { done <- SendFiles(a, src, nil) }()
	catalog, err := OpenOffer(b)
	if err != nil {
		t.Fatal(err)
	}
	defer catalog.Close()
	if len(catalog.Entries()) != 4 {
		t.Fatal(catalog.Entries())
	}
	if _, err := catalog.Download("../outside", dir, 0, nil); err == nil {
		t.Fatal("unpublished name accepted")
	}
	path, err := catalog.Download("tree/one", dir, 3, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(path, "hello"))
	if err != nil || string(data) != "yes" || filepath.Base(path) != "one" {
		t.Fatal(path, err)
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(path), "unwanted")); !os.IsNotExist(err) {
		t.Fatal("unexpected file")
	}
	if _, err := catalog.Download("tree", dir, 0, nil); err == nil {
		t.Fatal("offer consumed twice")
	}
}
