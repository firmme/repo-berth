package service

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"repo-berth/internal/provider"
	"strings"
	"testing"
)

func TestCloudReadScopedSnapshot(t *testing.T) {
	repo := provider.Repository{ID: 17, Name: "private", Private: true, CloneURL: "https://github.com/team/private.git"}
	repo.Owner.Login = "team"
	s, _, _ := newTestService(t, &fakeProvider{user: provider.User{ID: 41, Login: "reader"}, repos: []provider.Repository{repo}})
	a := authorize(t, s)
	task, e := s.SyncRepositories(a.ID)
	if e != nil || waitTask(t, s, task).State != "succeeded" {
		t.Fatal(e)
	}
	st, _ := s.Snapshot()
	id := st.Repositories[0].ID
	head, tree, blob := strings.Repeat("a", 40), strings.Repeat("b", 40), strings.Repeat("c", 40)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer private-access-token" {
			t.Errorf("bad auth or method")
			w.WriteHeader(403)
			return
		}
		switch strings.TrimPrefix(r.URL.RequestURI(), "/repos/team/private") {
		case "":
			fmt.Fprint(w, `{"default_branch":"feature/test"}`)
		case "/branches?per_page=100&page=1":
			fmt.Fprintf(w, `[{"name":"feature/test","commit":{"sha":"%s"}}]`, head)
		case "/git/commits/" + head:
			fmt.Fprintf(w, `{"tree":{"sha":"%s"}}`, tree)
		case "/git/trees/" + tree:
			fmt.Fprintf(w, `{"tree":[{"type":"blob","path":"文件.txt","size":5,"sha":"%s"}]}`, blob)
		case "/git/blobs/" + blob:
			fmt.Fprint(w, `{"encoding":"base64","size":5,"content":"aGVsbG8="}`)
		case "/commits?per_page=100&page=2&sha=" + head:
			fmt.Fprintf(w, `[{"sha":"%s","commit":{"message":"fix"}}]`, head)
		case "/commits/" + head + "?per_page=100&page=1":
			fmt.Fprint(w, `{"files":[{"filename":"文件.txt","patch":"+hello","additions":1}]}`)
		default:
			t.Errorf("unexpected %s", r.URL)
			w.WriteHeader(404)
		}
	}))
	defer server.Close()
	g := provider.NewGitHub()
	g.API = server.URL
	s.provider = g
	branches, e := s.CloudBranches(id, a.ID)
	if e != nil || len(branches.Branches) != 1 || branches.Branches[0].Commit.SHA != head || branches.Default != "feature/test" {
		t.Fatal(branches, e)
	}
	dir, e := s.CloudTree(id, a.ID, head, true)
	if e != nil || len(dir.Tree) != 1 || dir.Tree[0].SHA != blob {
		t.Fatal(dir, e)
	}
	file, e := s.CloudFile(id, a.ID, blob)
	if e != nil || file.Data != "hello" {
		t.Fatal(file, e)
	}
	history, e := s.CloudHistory(id, a.ID, head, 2)
	if e != nil || len(history) != 1 || history[0].Commit.Message != "fix" {
		t.Fatal(history, e)
	}
	detail, e := s.CloudCommitDetail(id, a.ID, head, 1)
	if e != nil || len(detail.Files) != 1 || detail.Files[0].Patch != "+hello" {
		t.Fatal(detail, e)
	}
	if _, e = s.CloudFile(id, a.ID, "../other"); e == nil {
		t.Fatal("accepted invalid object")
	}
	if _, e = s.CloudFile("other", a.ID, blob); e == nil {
		t.Fatal("access mismatch")
	}
	if _, e = s.CloudFile(id, "unrelated", blob); e == nil {
		t.Fatal("account mismatch")
	}
}
