package gitexec

import (
	"bytes"
	"context"
	"io"
	"repo-berth/internal/model"
	"strings"
)

const (
	maxListedFiles     = 50_000
	maxListedPathBytes = 64 << 10
	maxListedNameBytes = 32 << 20
)

func fileListLimit() error {
	return model.Err("FILE_LIMIT", "仓库文件列表过大，请使用外部工具查看")
}

// fileListWriter decodes literal, NUL-delimited paths directly from Git's pipe.
// Only the unfinished record is buffered separately from the parsed results.
type fileListWriter struct {
	pending []byte
	err     error
	accept  func(string) error
}

func (w *fileListWriter) Write(p []byte) (int, error) {
	n := len(p)
	for len(p) != 0 && w.err == nil {
		end := bytes.IndexByte(p, 0)
		part := p
		if end >= 0 {
			part = p[:end]
		}
		if len(w.pending)+len(part) > maxListedPathBytes {
			w.err = fileListLimit()
			break
		}
		if end < 0 {
			w.pending = append(w.pending, part...)
			break
		}
		if len(w.pending) != 0 {
			w.pending = append(w.pending, part...)
			part = w.pending
		}
		w.err = w.accept(string(part))
		w.pending = w.pending[:0]
		p = p[end+1:]
	}
	if w.err != nil {
		return n - len(p), w.err
	}
	return n, nil
}

func (r Runner) Files(ctx context.Context, path string) ([]FileEntry, error) {
	entries := []FileEntry{}
	seen := make(map[string]struct{})
	nameBytes := 0
	for _, list := range []struct {
		tracked, ignored bool
		args             []string
	}{
		{true, false, []string{"ls-files", "-z"}},
		{false, false, []string{"ls-files", "-z", "--others", "--exclude-standard"}},
		{false, true, []string{"ls-files", "-z", "--others", "--ignored", "--exclude-standard"}},
	} {
		offset, previousBytes := len(entries), nameBytes
		var writer *fileListWriter
		newWriter := func() io.Writer {
			for _, entry := range entries[offset:] {
				delete(seen, entry.Path)
			}
			entries = entries[:offset]
			nameBytes = previousBytes
			writer = &fileListWriter{accept: func(file string) error {
				directory := strings.HasSuffix(file, "/")
				file = strings.TrimSuffix(file, "/")
				if file == "" {
					return nil
				}
				if _, exists := seen[file]; exists {
					return nil
				}
				if len(entries) >= maxListedFiles || nameBytes+len(file) > maxListedNameBytes {
					return fileListLimit()
				}
				seen[file] = struct{}{}
				nameBytes += len(file)
				entries = append(entries, FileEntry{Path: file, Tracked: list.tracked, Ignored: list.ignored, Directory: directory})
				return nil
			}}
			return writer
		}
		_, err := r.runOutput(ctx, path, nil, nil, "", newWriter, list.args...)
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if writer != nil && writer.err != nil {
			return nil, writer.err
		}
		if err != nil {
			return nil, err
		}
		if len(writer.pending) != 0 {
			return nil, model.Err("GIT_FAILED", "Git 返回了不完整的文件列表")
		}
	}
	return entries, nil
}
