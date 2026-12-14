package service

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"repo-berth/internal/gitexec"
	"repo-berth/internal/model"
)

type WorkingTreeChild struct {
	Path        string `json:"path"`
	Directory   bool   `json:"directory"`
	Tracked     bool   `json:"tracked"`
	Ignored     bool   `json:"ignored"`
	HasChildren bool   `json:"hasChildren"`
	Repository  bool   `json:"repository"`
}
type WorkingTreePage struct {
	Entries []WorkingTreeChild `json:"entries"`
	Next    int                `json:"next"`
}

const workingTreePageSize = 160

func (s *Service) GitTreeCount(id string) (int, error) {
	c, err := s.gitCheckout(id)
	if err != nil {
		return 0, err
	}
	ctx, cancel := context.WithTimeout(s.ctx, 15*time.Second)
	defer cancel()
	return s.runner().CountTreeTracked(ctx, c.Path)
}

func (s *Service) GitTreeChildren(id, dir string, offset int, includeIgnored bool) (WorkingTreePage, error) {
	c, err := s.gitCheckout(id)
	if err != nil {
		return WorkingTreePage{}, err
	}
	ctx, cancel := context.WithTimeout(s.ctx, 20*time.Second)
	defer cancel()
	return workingTreeChildren(ctx, s.runner(), c.Path, dir, offset, includeIgnored)
}

func workingTreeChildren(ctx context.Context, runner gitexec.Runner, base, dir string, offset int, includeIgnored bool) (WorkingTreePage, error) {
	page := WorkingTreePage{Entries: []WorkingTreeChild{}, Next: -1}
	if offset < 0 {
		return page, model.Err("INVALID_PATH", "文件树页码无效")
	}
	root, err := os.OpenRoot(base)
	if err != nil {
		return page, err
	}
	defer root.Close()
	rel := "."
	if dir != "" {
		rel, err = workingFilePath(root, dir)
		if err != nil {
			return page, err
		}
		dir = filepath.ToSlash(rel)
		if _, err := root.Lstat(filepath.Join(rel, ".git")); !os.IsNotExist(err) {
			return page, model.Err("SUBMODULE", "请进入子仓库后查看")
		}
	}
	handle, err := root.Open(rel)
	if err != nil {
		return page, err
	}
	entries, err := handle.ReadDir(-1)
	handle.Close()
	if err != nil {
		return page, err
	}
	sort.Slice(entries, func(i, j int) bool {
		a, b := entries[i], entries[j]
		if a.IsDir() != b.IsDir() {
			return a.IsDir()
		}
		return strings.ToLower(a.Name()) < strings.ToLower(b.Name()) || (strings.EqualFold(a.Name(), b.Name()) && a.Name() < b.Name())
	})
	if offset >= len(entries) {
		return page, nil
	}
	tracked, err := runner.TreeTrackedChildren(ctx, base, dir)
	if err != nil {
		return page, err
	}
	end := min(offset+workingTreePageSize, len(entries))
	if end < len(entries) {
		page.Next = end
	}
	absolute := func(entry os.DirEntry) string {
		if dir == "" {
			return entry.Name()
		}
		return dir + "/" + entry.Name()
	}
	var candidates []string
	for _, entry := range entries[offset:end] {
		path := absolute(entry)
		if strings.EqualFold(entry.Name(), ".git") || gitexec.ValidFile(path) != nil || tracked[entry.Name()] {
			continue
		}
		if entry.IsDir() {
			path += "/"
		}
		candidates = append(candidates, path)
	}
	ignored, err := runner.TreeIgnored(ctx, base, candidates)
	if err != nil {
		return page, err
	}
	for _, entry := range entries[offset:end] {
		if err := ctx.Err(); err != nil {
			return page, err
		}
		path := absolute(entry)
		if strings.EqualFold(entry.Name(), ".git") || gitexec.ValidFile(path) != nil || ignored[path] && !includeIgnored {
			continue
		}
		node := WorkingTreeChild{Path: path, Directory: entry.IsDir(), Tracked: tracked[entry.Name()], Ignored: ignored[path]}
		if node.Directory {
			info, checkErr := root.Lstat(filepath.FromSlash(path))
			if checkErr == nil && info.Mode()&(os.ModeSymlink|os.ModeIrregular) == 0 {
				_, gitErr := root.Lstat(filepath.FromSlash(path + "/.git"))
				node.Repository = gitErr == nil
				if node.Repository {
					node.Directory = false
				} else if os.IsNotExist(gitErr) {
					node.HasChildren = workingTreeHasChild(root, path)
				}
			}
		}
		page.Entries = append(page.Entries, node)
	}
	return page, nil
}

func workingTreeHasChild(root *os.Root, path string) bool {
	folder, err := root.Open(filepath.FromSlash(path))
	if err != nil {
		return false
	}
	defer folder.Close()
	for {
		entries, err := folder.ReadDir(8)
		for _, child := range entries {
			if !strings.EqualFold(child.Name(), ".git") && gitexec.ValidFile(path+"/"+child.Name()) == nil {
				return true
			}
		}
		if err == io.EOF || err != nil {
			return false
		}
	}
}
