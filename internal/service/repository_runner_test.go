package service

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"repo-berth/internal/model"
	"runtime"
	"strings"

	"testing"
)

func TestManagedRepositoryDoesNotImplicitlyGrantTrust(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	_, path := importTestRepository(t, s)
	if paths := s.runner().TrustedDirectories; len(paths) != 0 {
		t.Fatal("implicit trust", paths)
	}
	if _, err := s.runner().Root(context.Background(), path); err != nil {
		t.Fatal(err)
	}
}

func TestNestedCheckoutCannotFallBackToParent(t *testing.T) {
	s, _, _ := newTestService(t, &fakeProvider{})
	_, parent := importTestRepository(t, s)
	child := filepath.Join(parent, "nested")
	if err := os.Mkdir(child, 0700); err != nil {
		t.Fatal(err)
	}
	treeGit(t, child, "init")
	id, err := s.ImportCheckout(child)
	if err != nil {
		t.Fatal(err)
	}
	c, _ := s.checkout(id)
	if err = os.RemoveAll(filepath.Join(child, ".git")); err != nil {
		t.Fatal(err)
	}
	if s.validateCheckout(c) == nil {
		t.Fatal("accepted parent after taking lock")
	}
	if _, err = s.GitStatus(id); err == nil {
		t.Fatal("displayed parent status")
	}
	if _, err = s.SwitchBranch(id, "other", true); err == nil {
		t.Fatal("switched parent")
	}
}

// Optional read-only verification against user-supplied paths. No imports,
// repository writes, global configuration changes or ownership changes.
func TestRepositoryRunnerReadOnlyExistingPaths(t *testing.T) {
	raw := os.Getenv("BERTH_MANAGED_READONLY_PATHS")
	if raw == "" {
		t.Skip("read-only diagnostics not requested")
	}
	var paths []string
	if err := json.Unmarshal([]byte(raw), &paths); err != nil {
		t.Fatal(err)
	}
	s, _, _ := newTestService(t, &fakeProvider{})
	for _, path := range paths {
		runner := s.runner()
		if _, err := runner.Root(context.Background(), path); err != nil {
			t.Errorf("%s root: %v", filepath.Base(path), err)
			continue
		}
		if _, err := runner.Remotes(context.Background(), path); err != nil {
			t.Errorf("%s remotes: %v", filepath.Base(path), err)
		}
	}
}

func TestWindowsLegacyCheckoutPathCaseAndSeparators(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows path spelling compatibility")
	}
	s, _, _ := newTestService(t, &fakeProvider{})
	id, _ := importTestRepository(t, s)
	if err := s.change(func(st *model.State) error {
		for i := range st.Checkouts {
			if st.Checkouts[i].ID == id {
				st.Checkouts[i].Path = strings.ToUpper(filepath.ToSlash(st.Checkouts[i].Path))
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GitStatus(id); err != nil {
		t.Fatal("valid legacy path rejected", err)
	}
	if health, err := s.CheckoutHealth(id); err != nil || health.State != CheckoutOK {
		t.Fatal(health, err)
	}
}
