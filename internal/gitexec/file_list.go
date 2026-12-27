package gitexec

import (
	"bytes"

	"repo-berth/internal/model"
)

const maxListedPathBytes = 64 << 10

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
