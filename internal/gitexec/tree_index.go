package gitexec

import (
	"context"
	"errors"
	"io"
	"strings"
)

const TrackedTreeLimit = 10000

var stopTreeIndex = errors.New("tree index limit")

// Visit only the Git index. Do not walk the working directory.
func (r Runner) visitTreeIndex(ctx context.Context, repo, dir string, visit func(string) error) error {
	args := []string{"ls-files", "--cached", "--deduplicate", "-z", "--"}
	if dir != "" {
		args = append(args, dir+"/")
	}
	var writer *fileListWriter
	_, err := r.runOutput(ctx, repo, nil, nil, "", func() io.Writer {
		writer = &fileListWriter{accept: visit}
		return writer
	}, args...)
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if writer != nil && writer.err != nil {
		return writer.err
	}
	return err
}

func (r Runner) CountTreeTracked(ctx context.Context, repo string) (int, error) {
	count := 0
	err := r.visitTreeIndex(ctx, repo, "", func(_ string) error {
		count++
		if count > TrackedTreeLimit {
			return stopTreeIndex
		}
		return nil
	})
	if errors.Is(err, stopTreeIndex) {
		err = nil
	}
	return count, err
}

func (r Runner) TreeTrackedChildren(ctx context.Context, repo, dir string) (map[string]bool, error) {
	names := make(map[string]bool)
	prefix := ""
	if dir != "" {
		prefix = dir + "/"
	}
	err := r.visitTreeIndex(ctx, repo, dir, func(path string) error {
		rel, ok := strings.CutPrefix(path, prefix)
		if ok {
			leaf, _, _ := strings.Cut(rel, "/")
			if leaf != "" {
				names[leaf] = true
			}
		}
		return nil
	})
	return names, err
}

// Query a bounded batch of paths, using Git's own ignore matcher.
func (r Runner) TreeIgnored(ctx context.Context, repo string, paths []string) (map[string]bool, error) {
	result := make(map[string]bool)
	if len(paths) == 0 {
		return result, nil
	}
	var input strings.Builder
	for _, path := range paths {
		input.WriteString("./")
		input.WriteString(path)
		input.WriteByte(0)
	}
	out, err := r.runInput(ctx, repo, nil, nil, input.String(), "check-ignore", "--no-index", "-z", "--stdin")
	if err != nil {
		return nil, err
	}
	for _, path := range strings.Split(out, "\x00") {
		if path != "" {
			result[strings.TrimSuffix(strings.TrimPrefix(path, "./"), "/")] = true
		}
	}
	return result, nil
}
