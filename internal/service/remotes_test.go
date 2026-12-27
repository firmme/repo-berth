package service

import (
	"repo-berth/internal/model"
	"testing"
)

func TestChangeRemoteAssociation(t *testing.T) {
	s, id, a := shareFixture(t, nil, false)
	const first = "https://github.com/org/one.git"
	const second = "https://github.com/org/two.git"
	if err := s.change(func(st *model.State) error {
		st.Repositories = []model.RemoteRepository{{ID: "one", CloneURL: first}, {ID: "two", CloneURL: second}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	change := func(op, old, url string, want bool) {
		t.Helper()
		err := s.ChangeRemote(id, op, "origin", old, url)
		if (err == nil) != want {
			t.Fatalf("%s %s: %v", op, url, err)
		}
	}
	change("add", "", "git@github.com:Org/One.git", true)
	c, _ := s.checkout(id)
	if c.RepositoryID != "one" || c.Remotes[0].URL != first {
		t.Fatal(c)
	}
	if err := s.SetAccessAccount(id, "origin", a); err != nil {
		t.Fatal(err)
	}
	change("add", "", second, false)
	change("edit", second, second, false)
	change("edit", first, second, true)
	st, _ := s.Snapshot()
	if st.Checkouts[0].RepositoryID != "two" || len(st.Bindings) != 0 {
		t.Fatal(st.Checkouts, st.Bindings)
	}
	change("remove", first, "", false)
	change("remove", second, "", true)
	c, _ = s.checkout(id)
	if c.RepositoryID != "" || len(c.Remotes) != 0 {
		t.Fatal(c)
	}
}
func TestChangeRemoteUnsafeInputs(t *testing.T) {
	s, id, _ := shareFixture(t, nil, false)
	for _, raw := range []string{"https://user:secret@github.com/a/b", "https://github.com.evil/a/b", "https://github.com/a/b?token=x", "https://github.com/a/%2fb", "ext::bad", "https://github.com/a/b\nextra"} {
		if s.ChangeRemote(id, "add", "origin", "", raw) == nil {
			t.Fatal(raw)
		}
	}
	const url = "https://github.com/a/b.git"
	for _, name := range []string{"--mirror", "..", "bad.lock", "a\nb"} {
		if s.ChangeRemote(id, "add", name, "", url) == nil {
			t.Fatal(name)
		}
	}
	if err := s.ChangeRemote(id, "add", "upstream", "", url); err != nil {
		t.Fatal(err)
	}
	c, _ := s.checkout(id)
	if _, err := s.runner().Run(s.ctx, c.Path, nil, nil, "config", "remote.upstream.pushurl", url); err != nil {
		t.Fatal(err)
	}
	if s.ChangeRemote(id, "edit", "upstream", url, "https://github.com/a/c") == nil {
		t.Fatal("overwrote split remote")
	}
}

func TestChangeRemoteBlocksRewritesBeforeWrite(t *testing.T) {
	s, id, _ := shareFixture(t, nil, false)
	c, _ := s.checkout(id)
	if _, err := s.runner().Run(s.ctx, c.Path, nil, nil, "config", "url.ssh://example.test/.pushInsteadOf", "https://github.com/org/"); err != nil {
		t.Fatal(err)
	}
	if s.ChangeRemote(id, "add", "origin", "", "https://github.com/org/project") == nil {
		t.Fatal("allowed rewritten push URL")
	}
	if remotes, err := s.runner().Remotes(s.ctx, c.Path); err != nil || len(remotes) != 0 {
		t.Fatal(remotes, err)
	}
	if err := s.ChangeRemote(id, "add", "origin", "", "https://github.com/other/project"); err != nil {
		t.Fatal(err)
	}
}

func TestEditedRemoteRequiresFreshTracking(t *testing.T) {
	s, id, _ := shareFixture(t, nil, false)
	const first = "https://github.com/org/first.git"
	const second = "https://github.com/org/second.git"
	if err := s.ChangeRemote(id, "add", "origin", "", first); err != nil {
		t.Fatal(err)
	}
	if err := s.ChangeRemote(id, "edit", "origin", first, second); err != nil {
		t.Fatal(err)
	}
	c, _ := s.checkout(id)
	if _, err := s.ImportCheckout(c.Path); err != nil {
		t.Fatal(err)
	}
	st, err := s.store.Load()
	if err != nil || !needsFetch(st.Checkouts[0], "origin") {
		t.Fatal("guard lost", err)
	}
	for _, op := range []string{"push", "pull", "fetch-merge"} {
		if _, err := s.GitNetwork(id, "origin", op); err == nil || err.Error() != fetchRequired().Error() {
			t.Fatal(op, err)
		}
	}
	if err := s.finishRemoteRefresh(id, "origin", first); err == nil {
		t.Fatal("accepted stale fetch")
	}
	if err := s.finishRemoteRefresh(id, "origin", second); err != nil {
		t.Fatal(err)
	}
	c, _ = s.checkout(id)
	if needsFetch(c, "origin") {
		t.Fatal("did not unlock")
	}
}
