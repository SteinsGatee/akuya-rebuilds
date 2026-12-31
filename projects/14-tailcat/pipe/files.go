package pipe

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

const manifestLimit = 4 << 20

// Entry represents one published item. Names always use forward slashes.
type Entry struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
	Dir  bool   `json:"dir,omitempty"`
}

// Progress tracks payload bytes, excluding framing and receipts.
type Progress struct {
	File         string
	Bytes, Total int64
}

type counter struct {
	Progress
	out    io.Writer
	notify func(Progress)
}

func (w *counter) Write(p []byte) (int, error) {
	n, err := w.out.Write(p)
	w.Bytes += int64(n)
	if w.notify != nil {
		w.notify(w.Progress)
	}
	return n, err
}

func validName(name string) bool {
	if name == "." || !utf8.ValidString(name) || !fs.ValidPath(name) || strings.ContainsAny(name, "\\:\x00\r\n") {
		return false
	}
	_, err := filepath.Localize(name)
	return err == nil
}

func validateManifest(entries []Entry) (int64, error) {
	if len(entries) == 0 {
		return 0, errors.New("empty file manifest")
	}
	dirs := make(map[string]bool)
	seen := make(map[string]bool)
	var total int64
	for _, e := range entries {
		if !validName(e.Name) || seen[e.Name] || e.Size < 0 || e.Size > math.MaxInt64-total || (e.Dir && e.Size != 0) {
			return 0, errors.New("invalid file name, size or duplicate")
		}
		if parent, _, ok := strings.Cut(e.Name, "/"); ok {
			if parent != entries[0].Name || !dirs[e.Name[:strings.LastIndexByte(e.Name, '/')]] {
				return 0, errors.New("missing parent directory")
			}
		} else if len(seen) > 0 {
			return 0, errors.New("expected a single top-level source")
		}
		seen[e.Name] = true
		dirs[e.Name] = e.Dir
		total += e.Size
	}
	return total, nil
}

func scan(root *os.Root, name string) ([]Entry, error) {
	var entries []Entry
	err := fs.WalkDir(root.FS(), name, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.Type()&fs.ModeSymlink != 0 {
			return fmt.Errorf("symlink not sent: %s", path)
		}
		stat, err := d.Info()
		if err != nil {
			return err
		}
		e := Entry{Name: path, Dir: stat.IsDir()}
		if !e.Dir {
			if !stat.Mode().IsRegular() {
				return fmt.Errorf("only regular files can be sent: %s", path)
			}
			e.Size = stat.Size()
		}
		entries = append(entries, e)
		return nil
	})
	return entries, err
}

func manifest(c net.Conn, body []byte) error {
	if len(body) == 0 || len(body) > manifestLimit {
		return errors.New("file manifest exceeds 4 MiB")
	}
	if err := binary.Write(c, binary.BigEndian, uint32(len(body))); err != nil {
		return err
	}
	_, err := c.Write(body)
	return err
}

// SendFiles sends only the named file or tree, and refuses symlinks and devices.
func SendFiles(c net.Conn, source string, progress func(Progress)) error {
	path, err := filepath.Abs(source)
	if err != nil {
		return err
	}
	root, err := os.OpenRoot(filepath.Dir(path))
	if err != nil {
		return err
	}
	defer root.Close()
	name := filepath.Base(path)
	if !validName(name) {
		return errors.New("select a named file or directory")
	}
	entries, err := scan(root, name)
	if err != nil {
		return err
	}
	total, err := validateManifest(entries)
	if err != nil {
		return err
	}
	data, err := json.Marshal(entries)
	if err != nil {
		return err
	}
	if err := manifest(c, data); err != nil {
		return err
	}
	var ready [1]byte
	if _, err = io.ReadFull(c, ready[:]); err != nil {
		return errors.New("receiver refused file list")
	}
	if ready[0] != 1 {
		session, ok := c.(*Session)
		if !ok || session.Service != Offer {
			return errors.New("only offers allow selection")
		}
		switch ready[0] {
		case 2: // The peer only requested the catalog.
			_, err = io.WriteString(c, receipt(0))
			return err
		case 3: // The peer chooses an index. No peer-supplied path reaches os.Open.
			var index uint32
			if err := binary.Read(c, binary.BigEndian, &index); err != nil {
				return err
			}
			if uint64(index) >= uint64(len(entries)) {
				return errors.New("unknown offer item")
			}
			entries = subtree(entries, int(index), false)
			total = 0
			for _, e := range entries {
				total += e.Size
			}
		default:
			return errors.New("unknown selection")
		}
	}
	counter := counter{Progress: Progress{Total: total}, out: c, notify: progress}
	for _, e := range entries {
		if e.Dir {
			continue
		}
		local, err := filepath.Localize(e.Name)
		if err != nil {
			return err
		}
		file, err := root.Open(local)
		if err != nil {
			return err
		}
		stat, err := file.Stat()
		if err != nil || !stat.Mode().IsRegular() || stat.Size() != e.Size {
			file.Close()
			return errors.New("source changed during transfer")
		}
		counter.File = e.Name
		_, err = io.CopyN(&counter, file, e.Size)
		file.Close()
		if err != nil {
			return err
		}
	}
	if _, err := c.Write([]byte{1}); err != nil {
		return err
	}
	if err := checkReceipt(c, total); err != nil {
		return err
	}
	_, err = c.Write([]byte{1})
	return err
}

func readManifest(c net.Conn) ([]Entry, error) {
	var length uint32
	if err := binary.Read(c, binary.BigEndian, &length); err != nil {
		return nil, err
	}
	if length == 0 || length > manifestLimit {
		return nil, errors.New("bad file manifest length")
	}
	body := make([]byte, length)
	if _, err := io.ReadFull(c, body); err != nil {
		return nil, err
	}
	var entries []Entry
	if err := json.Unmarshal(body, &entries); err != nil {
		return nil, err
	}
	_, err := validateManifest(entries)
	if err != nil {
		return nil, err
	}
	return entries, nil
}

// Catalog gives a dialer one read-only view of exactly the advertised tree.
type Catalog struct {
	peer     *Session
	entries  []Entry
	finished bool
}

// OpenOffer reads only names and sizes. Call Download or Close to complete the
// same one-use session without exposing arbitrary paths on the sending host.
func OpenOffer(s *Session) (*Catalog, error) {
	if s.Service != Offer {
		return nil, errors.New("a read-only offer is required")
	}
	items, err := readManifest(s)
	if err != nil {
		return nil, err
	}
	return &Catalog{peer: s, entries: items}, nil
}

func (o *Catalog) Entries() []Entry { return append([]Entry(nil), o.entries...) }

func (o *Catalog) Close() error {
	if o.finished {
		return nil
	}
	o.finished = true
	if _, err := o.peer.Write([]byte{2}); err != nil {
		return err
	}
	return checkReceipt(o.peer, 0)
}

func subtree(items []Entry, index int, local bool) []Entry {
	base := items[index].Name
	prefix := base[:strings.LastIndexByte(base, '/')+1]
	var result []Entry
	for _, e := range items {
		if e.Name != base && !strings.HasPrefix(e.Name, base+"/") {
			continue
		}
		if local {
			e.Name = strings.TrimPrefix(e.Name, prefix)
		}
		result = append(result, e)
	}
	return result
}

// Download accepts an exact name from Entries, including the top-level name.
func (o *Catalog) Download(name, dest string, limit int64, progress func(Progress)) (string, error) {
	if o.finished {
		return "", errors.New("offer already consumed")
	}
	for index, entry := range o.entries {
		if entry.Name != name {
			continue
		}
		o.finished = true
		request := binary.BigEndian.AppendUint32([]byte{3}, uint32(index))
		return receiveSelection(o.peer, subtree(o.entries, index, true), request, dest, limit, progress)
	}
	return "", errors.New("name absent from offered tree")
}

// ReceiveFiles creates a fresh private delivery directory under an existing
// destination. No received name can replace an existing file or symlink.
func ReceiveFiles(c net.Conn, dest string, limit int64, progress func(Progress)) (string, error) {
	items, err := readManifest(c)
	if err != nil {
		return "", err
	}
	return receiveSelection(c, items, []byte{1}, dest, limit, progress)
}

func receiveSelection(c net.Conn, entries []Entry, request []byte, dest string, limit int64, progress func(Progress)) (string, error) {
	total, err := validateManifest(entries)
	if err != nil {
		return "", err
	}
	if limit < 0 || limit > 0 && total > limit {
		return "", errors.New("delivery exceeds allowed size")
	}
	directory, err := os.MkdirTemp(dest, "paperpipe-")
	if err != nil {
		return "", err
	}
	complete := false
	defer func() {
		if !complete {
			_ = os.RemoveAll(directory)
		}
	}()
	root, err := os.OpenRoot(directory)
	if err != nil {
		return "", err
	}
	defer root.Close()
	if _, err := c.Write(request); err != nil {
		return "", err
	}
	counter := counter{Progress: Progress{Total: total}, notify: progress}
	for _, e := range entries {
		local, err := filepath.Localize(e.Name)
		if err != nil {
			return "", err
		}
		if e.Dir {
			if err := root.Mkdir(local, 0700); err != nil {
				return "", err
			}
			continue
		}
		file, err := root.OpenFile(local, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if err != nil {
			return "", err
		}
		counter.File = e.Name
		counter.out = file
		_, err = io.CopyN(&counter, c, e.Size)
		closeErr := file.Close()
		if err != nil {
			return "", err
		}
		if closeErr != nil {
			return "", closeErr
		}
	}
	var end [1]byte
	if _, err := io.ReadFull(c, end[:]); err != nil || end[0] != 1 {
		return "", errors.New("unfinished delivery")
	}
	complete = true
	result := filepath.Join(directory, entries[0].Name)
	if _, err := io.WriteString(c, receipt(total)); err != nil {
		return result, err
	}
	if err := c.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		return result, err
	}
	if _, err := io.ReadFull(c, end[:]); err != nil || end[0] != 1 {
		return result, errors.New("receipt not confirmed")
	}
	return result, nil
}
