package service

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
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
	return s.trees.children(ctx, s.runner(), c.Path, dir, offset, includeIgnored)
}

type treeCache struct {
	mu    sync.Mutex
	pages map[string]directorySnapshot
}
type directorySnapshot struct {
	entries       []os.DirEntry
	tracked       map[string]bool
	folder, index os.FileInfo
	expires       time.Time
}

// Keep only paged directories. Ignore rules and nested repositories are checked
// on every page, and the snapshot expires even on coarse timestamp filesystems.
func (cache *treeCache) children(ctx context.Context, runner gitexec.Runner, base, dir string, offset int, includeIgnored bool) (WorkingTreePage, error) {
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
	defer handle.Close()
	folder, err := handle.Stat()
	if err != nil {
		return page, err
	}
	var index os.FileInfo
	if cache != nil {
		if path, e := indexPath(ctx, runner, base); e == nil {
			index, _ = os.Stat(path)
		}
	}
	key := filepath.Join(base, rel)
	var snap directorySnapshot
	if cache != nil && index != nil {
		cache.mu.Lock()
		snap = cache.pages[key]
		cache.mu.Unlock()
	}
	if snap.entries == nil || time.Now().After(snap.expires) || !sameStamp(folder, snap.folder) || !sameStamp(index, snap.index) {
		entries, err := handle.ReadDir(-1)
		if err != nil {
			return page, err
		}
		sort.Slice(entries, func(i, j int) bool {
			a, b := entries[i], entries[j]
			if a.IsDir() != b.IsDir() {
				return a.IsDir()
			}
			x, y := strings.ToLower(a.Name()), strings.ToLower(b.Name())
			return x < y || x == y && a.Name() < b.Name()
		})
		if offset >= len(entries) {
			return page, nil
		}
		tracked, err := runner.TreeTrackedChildren(ctx, base, dir)
		if err != nil {
			return page, err
		}
		snap = directorySnapshot{entries, tracked, folder, index, time.Now().Add(15 * time.Second)}
		if cache != nil && index != nil && len(entries) > workingTreePageSize && len(entries) <= 50000 {
			cache.mu.Lock()
			if cache.pages == nil {
				cache.pages = make(map[string]directorySnapshot)
			}
			if len(cache.pages) >= 8 {
				for k := range cache.pages {
					delete(cache.pages, k)
					break
				}
			}
			cache.pages[key] = snap
			cache.mu.Unlock()
		}
	}
	entries, tracked := snap.entries, snap.tracked
	if offset >= len(entries) {
		return page, nil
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

func sameStamp(a, b os.FileInfo) bool {
	return a != nil && b != nil && os.SameFile(a, b) && a.ModTime().Equal(b.ModTime()) && a.Size() == b.Size()
}
func indexPath(ctx context.Context, runner gitexec.Runner, base string) (string, error) {
	meta := filepath.Join(base, ".git")
	if info, err := os.Lstat(meta); err == nil && info.IsDir() {
		return filepath.Join(meta, "index"), nil
	}
	raw, err := runner.Run(ctx, base, nil, nil, "rev-parse", "--git-path", "index")
	path := strings.TrimSuffix(raw, "\n")
	if !filepath.IsAbs(path) {
		path = filepath.Join(base, path)
	}
	return path, err
}
