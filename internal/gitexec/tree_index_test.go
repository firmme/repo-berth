package gitexec

import (
	"context"
	"fmt"
	"os/exec"
	"strings"
	"testing"
)

func TestTreeCountCapsAtFirstRecordOver10000(t *testing.T) {
	dir := t.TempDir()
	testGit(t, dir, "init")
	runner := Runner{}
	ctx := context.Background()
	hash, err := runner.runInput(ctx, dir, nil, nil, "data", "hash-object", "-w", "--stdin")
	if err != nil {
		t.Fatal(err)
	}
	var index strings.Builder
	for i := range 10000 {
		fmt.Fprintf(&index, "100644 %s\tdeep/dir/file-%05d.txt\x00", strings.TrimSpace(hash), i)
	}
	update := func(data string) {
		c := exec.Command("git", "update-index", "-z", "--index-info")
		c.Dir = dir
		c.Env = CleanEnv()
		c.Stdin = strings.NewReader(data)
		if out, err := c.CombinedOutput(); err != nil {
			t.Fatalf("%v %s", err, out)
		}
	}
	update(index.String())
	if n, err := runner.CountTreeTracked(ctx, dir); n != 10000 || err != nil {
		t.Fatalf("exact count: %d %v", n, err)
	}
	update(fmt.Sprintf("100644 %s\tlast.txt\x00", strings.TrimSpace(hash)))
	if n, err := runner.CountTreeTracked(ctx, dir); n != 10001 || err != nil {
		t.Fatalf("over cap: %d %v", n, err)
	}
}
