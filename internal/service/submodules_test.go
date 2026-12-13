package service

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSubmodulePinnedUpdate(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	id, root := importTestRepository(t, s)
	path := "libs/子 仓库"
	child := filepath.Join(root, filepath.FromSlash(path))
	fixtureGit(t, root, "init", "-b", "main", path)
	fixtureGit(t, child, "remote", "add", "origin", "https://github.com/org/lib.git")
	write := func(text string) {
		if e := os.WriteFile(filepath.Join(child, "data.txt"), []byte(text), 0644); e != nil {
			t.Fatal(e)
		}
	}
	write("recorded")
	target := gitCommitAll(t, child, "recorded")
	fixtureGit(t, root, "config", "-f", ".gitmodules", "submodule.lib.path", path)
	fixtureGit(t, root, "config", "-f", ".gitmodules", "submodule.lib.url", "../lib.git")
	gitCommitAll(t, root, "parent")
	write("new")
	latest := gitCommitAll(t, child, "new")
	list, e := s.PreviewSubmoduleUpdate(id, []string{path})
	if e != nil || len(list) != 1 {
		t.Fatal(list, e)
	}
	m := list[0]
	if m.State != "different" || m.Target != target || m.Current != latest || m.URL != "https://github.com/org/lib.git" || m.Reason != "" {
		t.Fatalf("%+v", m)
	}
	if e = s.StageFile(id, path, true); e != nil {
		t.Fatal(e)
	}
	if got := fixtureGit(t, root, "rev-parse", ":"+path); got != latest {
		t.Fatal(got)
	}
	if e = s.StageFile(id, path, false); e != nil {
		t.Fatal(e)
	}
	if e = s.DeleteWorkingPath(id, "libs"); e == nil {
		t.Fatal("deleted parent directory")
	}
	if e = s.SaveWorkingFile(id, path+"/data.txt", "oops"); e == nil {
		t.Fatal("crossed repository boundary")
	}
	update := func() string {
		task, e := s.UpdateSubmodules(id, []ModuleSelection{{path, m.Version, ""}}, true)
		if e != nil {
			t.Fatal(e)
		}
		result := waitTask(t, s, task)
		t.Log(result.Logs)
		return result.State
	}
	write("dirty")
	if update() == "succeeded" {
		t.Fatal("stale preview accepted")
	}
	write("new")
	if update() != "succeeded" {
		t.Fatal("update failed")
	}
	nested, e := s.OpenSubmodule(id, path)
	if e != nil || nested == id {
		t.Fatal(nested, e)
	}
	if got := fixtureGit(t, child, "rev-parse", "HEAD"); got != target {
		t.Fatal(got)
	}
	if got := fixtureGit(t, child, "rev-parse", "main"); got != latest {
		t.Fatal("lost local branch")
	}
}
func TestSubmoduleUninitialized(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	id, root := importTestRepository(t, s)
	gitCommitAll(t, root, "root")
	fixtureGit(t, root, "config", "-f", ".gitmodules", "submodule.lib.path", "lib")
	fixtureGit(t, root, "config", "-f", ".gitmodules", "submodule.lib.url", "https://other.example/org/lib")
	fixtureGit(t, root, "add", ".gitmodules")
	fixtureGit(t, root, "update-index", "--add", "--cacheinfo", "160000,"+strings.Repeat("a", 40)+",lib")
	list, e := s.ListSubmodules(id)
	if e != nil || len(list) != 1 || list[0].State != "uninitialized" || list[0].Reason == "" {
		t.Fatal(list, e)
	}
	if _, e = s.OpenSubmodule(id, "lib"); e == nil {
		t.Fatal("opened missing child")
	}
}

func TestReinitializeLocalModuleFromRecordedObject(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	id, root := importTestRepository(t, s)
	child := filepath.Join(root, "lib")
	fixtureGit(t, root, "init", "-b", "main", "lib")
	fixtureGit(t, child, "remote", "add", "origin", "https://github.com/org/lib.git")
	if e := os.WriteFile(filepath.Join(child, "local.txt"), []byte("here"), 0644); e != nil {
		t.Fatal(e)
	}
	gitCommitAll(t, child, "recorded")
	fixtureGit(t, root, "config", "-f", ".gitmodules", "submodule.lib.path", "lib")
	fixtureGit(t, root, "config", "-f", ".gitmodules", "submodule.lib.url", "../lib.git")
	gitCommitAll(t, root, "parent")
	fixtureGit(t, root, "submodule", "absorbgitdirs", "lib")
	fixtureGit(t, root, "submodule", "deinit", "--", "lib")
	list, e := s.ListSubmodules(id)
	if e != nil || len(list) != 1 || list[0].State != "uninitialized" {
		t.Fatal(list, e)
	}
	task, e := s.UpdateSubmodules(id, []ModuleSelection{{"lib", list[0].Version, ""}}, false)
	if e != nil {
		t.Fatal(e)
	}
	if result := waitTask(t, s, task); result.State != "succeeded" {
		t.Fatal(result)
	}
	if b, e := os.ReadFile(filepath.Join(child, "local.txt")); e != nil || string(b) != "here" {
		t.Fatal(string(b), e)
	}
}

func TestModuleRecursionOptIn(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	id, root := importTestRepository(t, s)
	child := filepath.Join(root, "child")
	leaf := filepath.Join(child, "leaf")
	for _, parent := range []string{root, child} {
		name := "child"
		if parent == child {
			name = "leaf"
		}
		fixtureGit(t, parent, "init", "-b", "main", name)
		fixtureGit(t, filepath.Join(parent, name), "remote", "add", "origin", "https://github.com/org/"+name+".git")
		fixtureGit(t, parent, "config", "-f", ".gitmodules", "submodule."+name+".path", name)
		fixtureGit(t, parent, "config", "-f", ".gitmodules", "submodule."+name+".url", "../"+name+".git")
	}
	write := func(v string) {
		if e := os.WriteFile(filepath.Join(leaf, "file"), []byte(v), 0644); e != nil {
			t.Fatal(e)
		}
	}
	write("one")
	old := gitCommitAll(t, leaf, "one")
	gitCommitAll(t, child, "child")
	gitCommitAll(t, root, "root")
	write("two")
	newer := gitCommitAll(t, leaf, "two")
	for _, recursive := range []bool{false, true} {
		list, e := s.ListSubmodules(id)
		if e != nil || len(list) != 1 {
			t.Fatal(list, e)
		}
		task, e := s.UpdateSubmodules(id, []ModuleSelection{{"child", list[0].Version, ""}}, recursive)
		if e != nil {
			t.Fatal(e)
		}
		if result := waitTask(t, s, task); result.State != "succeeded" {
			t.Fatal(result)
		}
		expected := newer
		if recursive {
			expected = old
		}
		if got := fixtureGit(t, leaf, "rev-parse", "HEAD"); got != expected {
			t.Fatal(got, expected)
		}
	}
}
