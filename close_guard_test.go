package main

import "testing"

func TestCloseGuard(t *testing.T) {
	calls := 0
	guard := closeGuard{request: func() { calls++ }}
	if !guard.allow() {
		t.Fatal("startup blocked")
	}
	guard.ready.Store(true)
	if guard.allow() || guard.allow() || calls != 2 {
		t.Fatal("closed before editor approval")
	}
	guard.approved.Store(true)
	if !guard.allow() || calls != 2 {
		t.Fatal("re-entered close check")
	}
}
