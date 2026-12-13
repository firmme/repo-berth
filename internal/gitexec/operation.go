package gitexec

import (
	"context"
	"os"
	"path/filepath"
	"repo-berth/internal/model"
	"strings"
)

func (r Runner) Operation(ctx context.Context, root string) (string, error) {
	dir, e := r.Run(ctx, root, nil, nil, "rev-parse", "--absolute-git-dir")
	if e != nil {
		return "", e
	}
	for _, item := range [][2]string{{"rebase-merge", "rebase"}, {"rebase-apply", "rebase"}, {"MERGE_HEAD", "merge"}, {"CHERRY_PICK_HEAD", "cherry-pick"}, {"REVERT_HEAD", "revert"}, {"sequencer", "sequencer"}} {
		if _, e := os.Lstat(filepath.Join(strings.TrimSpace(dir), item[0])); e == nil {
			return item[1], nil
		} else if !os.IsNotExist(e) {
			return "", e
		}
	}
	return "", nil
}
func (r Runner) RequireIdle(ctx context.Context, root string) error {
	op, e := r.Operation(ctx, root)
	if e != nil {
		return e
	}
	if op != "" {
		return model.Err("OPERATION_IN_PROGRESS", "请先完成或中止 "+op)
	}
	raw, e := r.Run(ctx, root, nil, nil, "ls-files", "-u", "-z")
	if e != nil {
		return e
	}
	if len(raw) > 0 {
		return model.Err("UNMERGED", "请先处理冲突文件")
	}
	return nil
}
