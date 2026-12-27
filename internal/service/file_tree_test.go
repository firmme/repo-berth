package service

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"repo-berth/internal/gitexec"
)

func treeGit(t *testing.T, dir string, args ...string) {
	t.Helper()
	c := exec.Command("git", args...)
	c.Dir = dir
	if out, err := c.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v %s", args, err, out)
	}
}

func TestWorkingTreeLazyPreservesTrackedAndHidesBuildOutput(t *testing.T) {
	repo := t.TempDir()
	treeGit(t, repo, "init")
	for _, dir := range []string{"src/deep/leaf", "target/debug/output", "empty", "ignored-but-tracked"} {
		if err := os.MkdirAll(filepath.Join(repo, dir), 0755); err != nil {
			t.Fatal(err)
		}
	}
	for _, f := range []string{"src/deep/leaf/file.txt", "target/debug/output/cache", "ignored-but-tracked/code.rs"} {
		if err := os.WriteFile(filepath.Join(repo, f), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(repo, ".gitignore"), []byte("/target/\n/ignored-but-tracked/\n"), 0600); err != nil {
		t.Fatal(err)
	}
	treeGit(t, repo, "add", "-f", "ignored-but-tracked/code.rs")
	ctx := context.Background()
	r := gitexec.Runner{}
	cache := treeCache{}
	get := func(dir string, off int, ignored bool) WorkingTreePage {
		t.Helper()
		page, err := cache.children(ctx, r, repo, dir, off, ignored)
		if err != nil {
			t.Fatal(err)
		}
		return page
	}
	find := func(page WorkingTreePage, name string) (WorkingTreeChild, bool) {
		for _, e := range page.Entries {
			if e.Path == name {
				return e, true
			}
		}
		return WorkingTreeChild{}, false
	}
	root := get("", 0, false)
	if e, ok := find(root, "src"); !ok || !e.HasChildren {
		t.Fatalf("missing child hint: %+v", root)
	}
	if e, ok := find(root, "empty"); !ok || e.HasChildren {
		t.Fatalf("empty has arrow: %+v", root)
	}
	if _, ok := find(root, "target"); ok {
		t.Fatal("ignored build root visible by default")
	}
	if _, ok := find(root, "src/deep"); ok {
		t.Fatal("returned descendants eagerly")
	}
	if e, ok := find(root, "ignored-but-tracked"); !ok || !e.Tracked || e.Ignored {
		t.Fatalf("tracked content hidden: %+v", root)
	}
	if e, ok := find(get("", 0, true), "target"); !ok || !e.Ignored || !e.HasChildren {
		t.Fatal("show ignored must display a collapsible target")
	}
	if e, ok := find(get("src", 0, false), "src/deep"); !ok || !e.HasChildren {
		t.Fatal("deep child hint missing")
	}
	if e, ok := find(get("src/deep/leaf", 0, false), "src/deep/leaf/file.txt"); !ok || e.HasChildren {
		t.Fatal("lazy final file missing")
	}
	if _, err := cache.children(ctx, r, repo, "../outside", 0, false); err == nil {
		t.Fatal("path escape accepted")
	}
	for i := range 340 {
		if err := os.WriteFile(filepath.Join(repo, "src", fmt.Sprintf("item-%03d", i)), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	a, b := get("src", 0, false), get("src", workingTreePageSize, false)
	if a.Next != workingTreePageSize || len(a.Entries) != workingTreePageSize || b.Entries[0].Path == a.Entries[len(a.Entries)-1].Path {
		t.Fatal("bad pagination")
	}
	if len(cache.pages) != 1 {
		t.Fatal("paged folder not cached")
	}
	treeGit(t, repo, "add", "src/item-000")
	if item, ok := find(get("src", 0, false), "src/item-000"); !ok || !item.Tracked {
		t.Fatal("stale index")
	}
	if e := os.Remove(filepath.Join(repo, "src", "item-001")); e != nil {
		t.Fatal(e)
	}
	if _, ok := find(get("src", 0, false), "src/item-001"); ok {
		t.Fatal("stale folder")
	}
}

func TestWorkingTreeRealGDesk(t *testing.T) {
	path := os.Getenv("REPO_BERTH_TEST_GDESK")
	if path == "" {
		t.Skip("optional real GDesk checkout")
	}
	runner := gitexec.Runner{}
	cache := treeCache{}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	start := time.Now()
	root, err := cache.children(ctx, runner, path, "", 0, false)
	if err != nil {
		t.Fatal(err)
	}
	foundApps := false
	for _, e := range root.Entries {
		if e.Path == "target" {
			t.Fatal("GDesk build output visible by default")
		}
		if e.Path == "apps" {
			foundApps = e.Directory && e.HasChildren
		}
	}
	if !foundApps {
		t.Fatal("GDesk apps has no expand hint")
	}
	rootElapsed := time.Since(start)
	apps, err := cache.children(ctx, runner, path, "apps", 0, false)
	if err != nil || len(apps.Entries) == 0 {
		t.Fatalf("GDesk apps lazy load: %v", err)
	}
	server, err := cache.children(ctx, runner, path, "apps/server/src", 0, false)
	if err != nil || len(server.Entries) == 0 {
		t.Fatalf("GDesk deep lazy load: %v", err)
	}
	count, err := runner.CountTreeTracked(ctx, path)
	if err != nil || count < 1 {
		t.Fatalf("tracked count %d: %v", count, err)
	}
	t.Logf("GDesk root %d entries in %s, apps %d, apps/server/src %d, tracked %d", len(root.Entries), rootElapsed, len(apps.Entries), len(server.Entries), count)
}
