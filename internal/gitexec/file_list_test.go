package gitexec

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"repo-berth/internal/model"
	"strings"
	"testing"
)

func TestFileListWriterHandlesChunkedRawPaths(t *testing.T) {
	var paths []string
	w := &fileListWriter{accept: func(path string) error {
		paths = append(paths, path)
		return nil
	}}
	for _, chunk := range []string{"pane\n", "name\x00directory/\x00ta", "b\tname\x00"} {
		if n, err := w.Write([]byte(chunk)); n != len(chunk) || err != nil {
			t.Fatalf("bytes written %d, error %v", n, err)
		}
	}
	if strings.Join(paths, "|") != "pane\nname|directory/|tab\tname" || len(w.pending) != 0 {
		t.Fatalf("paths: %#v, pending: %q", paths, w.pending)
	}
	if _, err := w.Write(bytes.Repeat([]byte{'x'}, maxListedPathBytes+1)); err == nil {
		t.Fatal("oversized path accepted")
	}
}

func TestFilesStreamsIndexLargerThanCommandOutputCap(t *testing.T) {
	if testing.Short() {
		t.Skip("requires real Git with a large synthetic index")
	}
	path := t.TempDir()
	testGit(t, path, "init")
	r := Runner{}
	ctx := context.Background()
	hash, err := r.runInput(ctx, path, nil, nil, "contents", "hash-object", "-w", "--stdin")
	if err != nil {
		t.Fatal(err)
	}
	const count = 24_000
	stem := strings.Repeat("x", 180)
	var index strings.Builder
	for i := range count {
		fmt.Fprintf(&index, "100644 %s\t%s-%05d\x00", strings.TrimSpace(hash), stem, i)
	}
	cmd := exec.Command("git", "update-index", "-z", "--index-info")
	cmd.Dir = path
	cmd.Env = CleanEnv()
	cmd.Stdin = strings.NewReader(index.String())
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("write index: %v %s", err, b)
	}
	for f, data := range map[string]string{".gitignore": "*.ignored\n", "extra.ignored": "", "extra.txt": ""} {
		if err := os.WriteFile(filepath.Join(path, f), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	var appError *model.AppError
	if _, err := r.Run(ctx, path, nil, nil, "ls-files", "-z"); !errors.As(err, &appError) || appError.Code != "OUTPUT_LIMIT" {
		t.Fatalf("ordinary Git output limit must stay active, got %v", err)
	}
	files, err := r.Files(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != count+3 {
		t.Fatalf("file count %d, want %d", len(files), count+3)
	}
	last := FileEntry{Path: fmt.Sprintf("%s-%05d", stem, count-1), Tracked: true}
	if files[count-1] != last || files[count+1] != (FileEntry{Path: "extra.txt"}) || files[count+2] != (FileEntry{Path: "extra.ignored", Ignored: true}) {
		t.Fatalf("unexpected boundary entries: %+v", files[count-1:])
	}
}
