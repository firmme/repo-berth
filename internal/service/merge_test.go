package service

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func fixtureGit(t *testing.T, path string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = path
	out, e := cmd.CombinedOutput()
	if e != nil {
		t.Fatalf("git %v: %v %s", args, e, out)
	}
	return strings.TrimSpace(string(out))
}
func TestMergeResolutionAndAbort(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	id, path := importTestRepository(t, s)
	if e := s.SetCheckoutIdentity(id, "Test", "test@example.org"); e != nil {
		t.Fatal(e)
	}
	file := "中文 space.txt"
	write := func(text string) {
		if e := os.WriteFile(filepath.Join(path, file), []byte(text), 0644); e != nil {
			t.Fatal(e)
		}
	}
	write("base\n")
	gitCommitAll(t, path, "base")
	fixtureGit(t, path, "switch", "-c", "topic")
	write("topic\n")
	gitCommitAll(t, path, "topic")
	fixtureGit(t, path, "switch", "main")
	write("main\n")
	gitCommitAll(t, path, "main")
	for _, abort := range []bool{true, false} {
		p, e := s.PreviewMerge(id, "refs/heads/topic")
		if e != nil || p.Ahead != 1 || p.Behind != 1 {
			t.Fatalf("%+v %v", p, e)
		}
		task, e := s.StartMerge(id, "origin", p)
		if e != nil {
			t.Fatal(e)
		}
		if result := waitTask(t, s, task); result.ErrorCode != "MERGE_CONFLICT" {
			t.Fatalf("%+v", result)
		}
		m, e := s.MergeStatus(id)
		if e != nil || len(m.Files) != 1 || m.Files[0] != file {
			t.Fatalf("%+v %v", m, e)
		}
		if abort {
			if e = s.FinishMerge(id, "origin", m.Version, "", true); e != nil {
				t.Fatal(e)
			}
			continue
		}
		if e = s.StageFile(id, file, true); e == nil {
			t.Fatal("ordinary stage bypass")
		}
		d, e := s.ReadConflict(id, file)
		if e != nil || d.Base != "base\n" || d.Theirs != "topic\n" {
			t.Fatalf("%+v %v", d, e)
		}
		if e = s.ResolveConflict(id, file, d.Version, "draft", d.Content+"notes"); e != nil {
			t.Fatal(e)
		}
		draft, e := s.ReadConflict(id, file)
		if e != nil || !strings.HasSuffix(draft.Content, "notes") || !draft.HasTheirs {
			t.Fatal("draft incorrectly staged", e)
		}
		write("external\r\n")
		if e = s.ResolveConflict(id, file, d.Version, "edit", "merged"); e == nil {
			t.Fatal("stale write")
		}
		d, e = s.ReadConflict(id, file)
		if e != nil {
			t.Fatal(e)
		}
		if e = s.ResolveConflict(id, file, d.Version, "edit", "merged\n"); e != nil {
			t.Fatal(e)
		}
		if b, _ := os.ReadFile(filepath.Join(path, file)); string(b) != "merged\r\n" {
			t.Fatalf("lost CRLF %q", b)
		}
		m, e = s.MergeStatus(id)
		if e != nil || len(m.Files) != 0 {
			t.Fatal(m, e)
		}
		if e = s.FinishMerge(id, "origin", m.Version, "merged", false); e != nil {
			t.Fatal(e)
		}
		if len(strings.Fields(fixtureGit(t, path, "rev-list", "--parents", "-1", "HEAD"))) != 3 {
			t.Fatal("missing parent")
		}
	}
}

func TestMergeBinaryDeleteAndAdd(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	id, root := importTestRepository(t, s)
	if e := s.SetCheckoutIdentity(id, "Tester", "test@example.org"); e != nil {
		t.Fatal(e)
	}
	write := func(name, data string) {
		if e := os.WriteFile(filepath.Join(root, name), []byte(data), 0644); e != nil {
			t.Fatal(e)
		}
	}
	write("binary", "\x00initial")
	write("deleted", "old")
	gitCommitAll(t, root, "first")
	fixtureGit(t, root, "switch", "-c", "other")
	write("binary", "\x00incoming")
	write("added", "incoming")
	fixtureGit(t, root, "rm", "deleted")
	gitCommitAll(t, root, "other")
	fixtureGit(t, root, "switch", "main")
	write("binary", "\x00current")
	write("deleted", "edited")
	write("added", "current")
	gitCommitAll(t, root, "main")
	p, e := s.PreviewMerge(id, "refs/heads/other")
	if e != nil {
		t.Fatal(e)
	}
	task, e := s.StartMerge(id, "origin", p)
	if e != nil {
		t.Fatal(e)
	}
	if result := waitTask(t, s, task); result.ErrorCode != "MERGE_CONFLICT" {
		t.Fatal(result)
	}
	for _, tc := range []struct{ name, action string }{{"binary", "theirs"}, {"deleted", "delete"}, {"added", "ours"}} {
		d, e := s.ReadConflict(id, tc.name)
		if e != nil {
			t.Fatal(e)
		}
		if tc.name == "binary" && !d.Binary {
			t.Fatal("binary offered text editing")
		}
		if tc.name == "deleted" && d.HasTheirs {
			t.Fatal("missing deletion")
		}
		if tc.name == "added" && s.ResolveConflict(id, tc.name, d.Version, "edit", d.Content) == nil {
			t.Fatal("accepted markers")
		}
		if e = s.ResolveConflict(id, tc.name, d.Version, tc.action, ""); e != nil {
			t.Fatal(tc.name, e)
		}
	}
	if data, e := os.ReadFile(filepath.Join(root, "binary")); e != nil || string(data) != "\x00incoming" {
		t.Fatal(data, e)
	}
	if _, e := os.Stat(filepath.Join(root, "deleted")); !os.IsNotExist(e) {
		t.Fatal(e)
	}
	if m, e := s.MergeStatus(id); e != nil || len(m.Files) != 0 {
		t.Fatal(m, e)
	}
}
