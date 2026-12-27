package service

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSavingUntouchedFilesPreservesBytesAndMtime(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	id, dir := importTestRepository(t, s)
	for _, text := range []string{"one\ntwo\n", "one\r\ntwo\r\n", "one\r\ntwo\n"} {
		full := filepath.Join(dir, "untouched.txt")
		if err := os.WriteFile(full, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
		stamp := time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)
		if err := os.Chtimes(full, stamp, stamp); err != nil {
			t.Fatal(err)
		}
		if err := s.SaveWorkingFile(id, "untouched.txt", normalizeLineEndings(text, "LF")); err != nil {
			t.Fatal(err)
		}
		got, err := os.ReadFile(full)
		if err != nil || string(got) != text {
			t.Fatalf("untouched file rewritten: %q %v", got, err)
		}
		info, err := os.Stat(full)
		if err != nil || !info.ModTime().Equal(stamp) {
			t.Fatalf("untouched file mtime changed: %+v %v", info, err)
		}
	}
	state, _ := s.Snapshot()
	for _, task := range state.Tasks {
		if task.Kind == "line_endings" {
			t.Fatal("unchanged file should not generate a format notice")
		}
	}
}

func TestEditedAndNewFilesReportActualLineEndingChanges(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	id, dir := importTestRepository(t, s)
	if err := os.WriteFile(filepath.Join(dir, "mixed.txt"), []byte("one\r\ntwo\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveWorkingFile(id, "mixed.txt", "one\nchanged\n"); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveWorkingFile(id, "new.txt", "new\r\nfile\r\n"); err != nil {
		t.Fatal(err)
	}
	state, _ := s.Snapshot()
	notices := []string{}
	for _, task := range state.Tasks {
		if task.Kind == "line_endings" {
			notices = append(notices, task.Progress)
		}
	}
	if len(notices) != 2 || !strings.Contains(strings.Join(notices, "\n"), "mixed.txt：Mixed → LF") || !strings.Contains(strings.Join(notices, "\n"), "new.txt：CRLF → LF") {
		t.Fatalf("missing format notices: %v", notices)
	}
	for _, name := range []string{"mixed.txt", "new.txt"} {
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil || strings.Contains(string(data), "\r") {
			t.Fatalf("expected saved LF: %s %q %v", name, data, err)
		}
	}
}

func TestNativeStagingConversionNotifiesWithoutRewritingWorkingFile(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	id, dir := importTestRepository(t, s)
	for key, value := range map[string]string{"core.autocrlf": "true", "core.safecrlf": "false"} {
		if _, err := s.runner().Run(s.ctx, dir, nil, nil, "config", key, value); err != nil {
			t.Fatal(err)
		}
	}
	full := filepath.Join(dir, "new.txt")
	if err := os.WriteFile(full, []byte("one\r\ntwo\r\n"), 0600); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := s.StageFile(id, "new.txt", true); err != nil {
			t.Fatal(err)
		}
	}
	data, err := os.ReadFile(full)
	if err != nil || string(data) != "one\r\ntwo\r\n" {
		t.Fatalf("working file rewritten: %q %v", data, err)
	}
	index, err := s.runner().Run(s.ctx, dir, nil, nil, "show", ":new.txt")
	if err != nil || index != "one\ntwo\n" {
		t.Fatalf("native staging conversion missing: %q %v", index, err)
	}
	state, _ := s.Snapshot()
	count := 0
	for _, task := range state.Tasks {
		if task.Kind == "line_endings" {
			count++
			if !strings.Contains(task.Progress, "CRLF → LF（Git 暂存转换，工作文件保持原样）") {
				t.Fatalf("incorrect conversion notice: %+v", task)
			}
		}
	}
	if count != 1 {
		t.Fatalf("expected one notice, got %d", count)
	}
}

func TestLargeSelectionUsesBoundedGitArguments(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	id, dir := importTestRepository(t, s)
	var paths []string
	for i := range 320 {
		name := fmt.Sprintf("batch %03d [%s].txt", i, strings.Repeat("x", 95))
		if err := os.WriteFile(filepath.Join(dir, name), []byte("test"), 0600); err != nil {
			t.Fatal(err)
		}
		paths = append(paths, name)
	}
	for _, stage := range []bool{true, false} {
		if err := s.StageFiles(id, paths, stage); err != nil {
			t.Fatal(err)
		}
		staged := fixtureGit(t, dir, "diff", "--cached", "--name-only")
		if stage && len(strings.Split(staged, "\n")) != len(paths) || !stage && staged != "" {
			t.Fatal("wrong selection")
		}
	}
}
