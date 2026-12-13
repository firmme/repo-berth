package service

import (
	"context"
	"net/url"
	"os"
	"path/filepath"
	"repo-berth/internal/gitexec"
	"repo-berth/internal/model"
	"strings"
)

type Submodule struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	URL     string `json:"url"`
	Target  string `json:"target"`
	Current string `json:"current"`
	Branch  string `json:"branch"`
	State   string `json:"state"`
	Reason  string `json:"reason"`
	Version string `json:"version"`
}
type ModuleSelection struct {
	Path    string `json:"path"`
	Version string `json:"version"`
	Account string `json:"account"`
}

func moduleURL(origin, raw string) string {
	if strings.HasPrefix(raw, "../") || strings.HasPrefix(raw, "./") {
		if _, e := gitexec.GitHubTarget(origin); e != nil {
			return ""
		}
		base, _ := url.Parse(strings.TrimSuffix(origin, "/") + "/")
		next, e := base.Parse(raw)
		if e != nil {
			return ""
		}
		raw = next.String()
	}
	key, e := gitexec.GitHubTarget(raw)
	if e != nil {
		return ""
	}
	return "https://github.com/" + key + ".git"
}
func (s *Service) ListSubmodules(id string) ([]Submodule, error) {
	c, e := s.gitCheckout(id)
	if e != nil {
		return nil, e
	}
	return s.modules(s.ctx, c.Path)
}
func (s *Service) modules(ctx context.Context, root string) ([]Submodule, error) {
	return s.readModules(ctx, root, "")
}
func (s *Service) readModules(ctx context.Context, root, only string) ([]Submodule, error) {
	r := s.runner()
	base, e := r.Root(ctx, root)
	if e != nil || base != root {
		return nil, model.Err("REPOSITORY_CHANGED", "父仓库路径已改变")
	}
	args := []string{"ls-files", "--stage", "-z"}
	if only != "" {
		args = append(args, "--", only)
	}
	index, e := r.Run(ctx, root, nil, nil, args...)
	if e != nil {
		return nil, e
	}
	result := []Submodule{}
	if !strings.Contains(index, "160000 ") {
		return result, nil
	}
	names, urls := map[string]string{}, map[string]string{}
	cfg, configErr := r.Run(ctx, root, nil, nil, "config", "--no-includes", "--blob", ":.gitmodules", "-z", "--list")
	for _, item := range strings.Split(cfg, "\x00") {
		key, value, ok := strings.Cut(item, "\n")
		if !ok || !strings.HasPrefix(key, "submodule.") {
			continue
		}
		key = strings.TrimPrefix(key, "submodule.")
		if strings.HasSuffix(key, ".path") {
			names[value] = strings.TrimSuffix(key, ".path")
		}
		if strings.HasSuffix(key, ".url") {
			urls[strings.TrimSuffix(key, ".url")] = value
		}
	}
	origin, _ := r.Run(ctx, root, nil, nil, "remote", "get-url", "origin")
	seen := map[string]bool{}
	for _, item := range strings.Split(index, "\x00") {
		if !strings.HasPrefix(item, "160000 ") {
			continue
		}
		meta, path, _ := strings.Cut(item, "\t")
		fields := strings.Fields(meta)
		if seen[path] || len(fields) != 3 {
			continue
		}
		seen[path] = true
		name := names[path]
		address := moduleURL(strings.TrimSpace(origin), urls[name])
		m := Submodule{Name: name, Path: path, URL: address, Target: fields[1], State: "invalid"}
		if configErr != nil || name == "." || name == "" || filepath.ToSlash(filepath.Clean(name)) != name || path == "." || gitexec.ValidFile(name) != nil || strings.ContainsAny(name, "\r\n\\") || strings.ContainsAny(path, "\r\n\\") || filepath.ToSlash(filepath.Clean(path)) != path {
			m.Reason = "子模块配置缺失或路径无效"
		} else if fields[2] != "0" {
			m.State = "conflict"
			m.Reason = "父仓库指针冲突，请使用外部 Git 工具解决"
		} else {
			s.inspectModule(ctx, root, &m)
			if address == "" {
				m.URL = safeRemote(urls[name])
				m.Reason = "仅支持 GitHub HTTPS 或可解析的相对地址，请使用外部 Git 工具"
			}
		}
		m.Version = documentVersion([]byte(strings.Join([]string{m.Path, m.Name, m.URL, m.Target, m.Current, m.State, m.Branch, m.Reason}, "\x00")))
		result = append(result, m)
	}
	return result, nil
}
func (s *Service) inspectModule(ctx context.Context, parent string, m *Submodule) {
	r := s.runner()
	root, name, e := openWorkingFilePath(parent, m.Path)
	if e != nil {
		m.Reason = "无法安全访问子模块路径"
		return
	}
	defer root.Close()
	child := filepath.Join(parent, name)
	info, e := root.Lstat(filepath.Join(name, ".git"))
	if os.IsNotExist(e) {
		entries, err := os.ReadDir(child)
		if os.IsNotExist(err) || (err == nil && len(entries) == 0) {
			m.State = "uninitialized"
			return
		}
		m.Reason = "目标目录非空或不可读取"
		return
	}
	if e != nil || (!info.IsDir() && !info.Mode().IsRegular()) {
		m.Reason = "子模块元数据异常"
		return
	}
	actual, e := r.Root(ctx, child)
	canonical, err := gitexec.Canonical(child)
	if e != nil || err != nil || actual != canonical {
		m.Reason = "子仓库根目录异常"
		return
	}
	head, e := r.Run(ctx, child, nil, nil, "rev-parse", "--verify", "HEAD")
	if e != nil {
		m.Reason = "无法读取子仓库提交"
		return
	}
	m.Current = strings.TrimSpace(head)
	branch, _ := r.Run(ctx, child, nil, nil, "symbolic-ref", "--short", "-q", "HEAD")
	m.Branch = strings.TrimSpace(branch)
	if e = r.RequireIdle(ctx, child); e != nil {
		m.State = "conflict"
		m.Reason = e.Error()
		return
	}
	dirty, e := r.Run(ctx, child, nil, nil, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=all")
	if e != nil {
		m.Reason = "无法确认子仓库工作区状态"
		return
	}
	cached, e := r.Run(ctx, child, nil, nil, "diff", "--cached", "--name-only", "-z", "--ignore-submodules=none")
	if e != nil {
		m.Reason = "无法确认子仓库暂存区状态"
		return
	}
	if dirty != "" || cached != "" {
		m.State = "dirty"
		m.Reason = "有未提交的修改或未跟踪文件"
		return
	}
	if m.Current == m.Target {
		m.State = "synced"
		return
	}
	m.State = "different"
	if m.Branch == "" {
		refs, e := r.Run(ctx, child, nil, nil, "for-each-ref", "--contains=HEAD", "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags")
		if e != nil || strings.TrimSpace(refs) == "" {
			if _, e = r.Run(ctx, child, nil, nil, "merge-base", "--is-ancestor", "HEAD", m.Target); e != nil {
				m.Reason = "分离 HEAD 有未保留的提交，请先创建分支"
				return
			}
		}
	}
	origin, e := r.Run(ctx, child, nil, nil, "remote", "get-url", "origin")
	if e != nil || moduleURL("", strings.TrimSpace(origin)) != m.URL {
		m.Reason = "子仓库 origin 与 .gitmodules 不一致"
	}
}
func (s *Service) OpenSubmodule(id, path string) (string, error) {
	c, e := s.gitCheckout(id)
	if e != nil {
		return "", e
	}
	list, e := s.modules(s.ctx, c.Path)
	if e != nil {
		return "", e
	}
	for _, m := range list {
		if m.Path == path && m.Current != "" {
			return s.importPath(s.ctx, filepath.Join(c.Path, filepath.FromSlash(path)))
		}
	}
	return "", model.Err("SUBMODULE", "请先初始化或修复子模块")
}
func (s *Service) PreviewSubmoduleUpdate(id string, paths []string) ([]Submodule, error) {
	list, e := s.ListSubmodules(id)
	if e != nil {
		return nil, e
	}
	wanted := map[string]bool{}
	for _, p := range paths {
		wanted[p] = true
	}
	result := []Submodule{}
	for _, m := range list {
		if wanted[m.Path] {
			result = append(result, m)
			delete(wanted, m.Path)
		}
	}
	if len(wanted) > 0 || len(result) == 0 {
		return nil, model.Err("SUBMODULE", "子模块已变化，请刷新列表")
	}
	return result, nil
}
func (s *Service) UpdateSubmodules(id string, items []ModuleSelection, recursive bool) (string, error) {
	c, e := s.gitCheckout(id)
	if e != nil {
		return "", e
	}
	if len(items) == 0 {
		return "", model.Err("SUBMODULE", "请选择子模块")
	}
	return s.task("submodules", id, func(ctx context.Context, task string) error {
		lock := s.workLock(c.Path)
		if e := lock.Lock(ctx); e != nil {
			return e
		}
		defer lock.Unlock()
		if e := s.validateCheckout(c); e != nil {
			return e
		}
		return s.updateModules(ctx, task, c.Path, items, recursive, "", 0)
	})
}
func (s *Service) updateModules(ctx context.Context, task, parent string, items []ModuleSelection, recursive bool, prefix string, depth int) error {
	if depth >= 16 {
		return model.Err("SUBMODULE", "递归层级超过 16，请进入子仓库后继续")
	}
	r := s.runner()
	if e := r.RequireIdle(ctx, parent); e != nil {
		return e
	}
	list, e := s.modules(ctx, parent)
	if e != nil {
		return e
	}
	byPath := map[string]Submodule{}
	for _, m := range list {
		byPath[m.Path] = m
	}
	failed := false
	for _, selection := range items {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		m, ok := byPath[selection.Path]
		if !ok {
			return model.Err("SUBMODULE_CHANGED", "列表已变化，请刷新")
		}
		label := prefix + m.Path
		report := func(msg string) { _ = s.updateTask(task, func(t *model.Task) { t.Progress = label + " · " + msg }) }
		if m.Version != selection.Version {
			report("跳过：状态已变化，请重新预览")
			failed = true
			continue
		}
		if m.Reason != "" {
			report("跳过：" + m.Reason)
			failed = true
			continue
		}
		report("检查 " + m.Target[:8])
		err := func() error {
			child := filepath.Join(parent, filepath.FromSlash(m.Path))
			if canonical, e := gitexec.Canonical(child); e == nil {
				child = canonical
			}
			lock := s.workLock(child)
			if e := lock.Lock(ctx); e != nil {
				return e
			}
			defer lock.Unlock()
			if m.State == "synced" && recursive {
				check, e := s.readModules(ctx, parent, m.Path)
				if e != nil {
					return e
				}
				if len(check) != 1 || check[0].Version != m.Version {
					return model.Err("SUBMODULE_CHANGED", "子模块已变化，请重新预览")
				}
			}
			if m.State != "synced" {
				if e := s.updateOneModule(ctx, parent, m, selection.Account); e != nil {
					return e
				}
				report("已更新至 " + m.Target[:8])
			} else {
				report("已同步，跳过")
			}
			if recursive {
				canonical, e := gitexec.Canonical(child)
				if e != nil {
					return e
				}
				nested, e := s.modules(ctx, canonical)
				if e != nil {
					return e
				}
				next := []ModuleSelection{}
				for _, n := range nested {
					next = append(next, ModuleSelection{n.Path, n.Version, selection.Account})
				}
				if len(next) > 0 {
					return s.updateModules(ctx, task, canonical, next, true, label+"/", depth+1)
				}
			}
			return nil
		}()
		if err != nil {
			report("失败：" + err.Error())
			failed = true
		}
	}
	if failed {
		return model.Err("SUBMODULE", "部分子模块未更新，请查看任务日志并重试")
	}
	return nil
}
func (s *Service) updateOneModule(ctx context.Context, parent string, m Submodule, account string) error {
	r := s.runner()
	var auth *gitexec.Auth
	if account != "" {
		a, e := s.account(account)
		if e != nil {
			return e
		}
		lock := s.accountLock(accountIdentity(a))
		if e = lock.Lock(ctx); e != nil {
			return e
		}
		defer lock.Unlock()
		a, e = s.account(account)
		if e != nil {
			return e
		}
		token, e := s.vault.Get(a.CredentialRef)
		if e != nil {
			return e
		}
		helper, e := os.Executable()
		if e != nil {
			return e
		}
		auth = &gitexec.Auth{URL: m.URL, Login: a.Login, Token: token, Helper: helper}
	}
	child := filepath.Join(parent, filepath.FromSlash(m.Path))
	config := []string{"protocol.allow=never", "protocol.https.allow=always", "protocol.ssh.allow=never", "protocol.git.allow=never", "protocol.http.allow=never", "submodule.recurse=false", "fetch.recurseSubmodules=false"}
	current, e := s.readModules(ctx, parent, m.Path)
	if e != nil {
		return e
	}
	valid := false
	for _, n := range current {
		if n.Path == m.Path && n.Version == m.Version && n.Reason == "" {
			valid = true
		}
	}
	if !valid {
		return model.Err("SUBMODULE_CHANGED", "子模块状态已改变")
	}
	if m.State == "uninitialized" {
		raw, e := r.Run(ctx, parent, nil, nil, "diff", "--name-only", "--", ".gitmodules")
		if e != nil || raw != "" {
			return model.Err("SUBMODULE", "请先处理 .gitmodules 的工作区变更")
		}
		if _, e = r.Run(ctx, parent, nil, config, "submodule", "init", "--", m.Path); e != nil {
			return e
		}
		actual, e := r.Run(ctx, parent, nil, nil, "config", "--get", "submodule."+m.Name+".url")
		if e != nil || moduleURL("", strings.TrimSpace(actual)) != m.URL {
			return model.Err("SUBMODULE", "本地配置与预览的子模块地址不同，请检查配置")
		}
		config = append(config, "submodule."+m.Name+".url="+m.URL)
		if _, e = r.Run(ctx, parent, auth, config, "submodule", "update", "--init", "--checkout", "--", m.Path); e != nil {
			return e
		}
	} else {
		if _, e = r.Run(ctx, child, nil, nil, "cat-file", "-e", m.Target+"^{commit}"); e != nil {
			if _, e = r.Run(ctx, child, auth, config, "fetch", "--no-tags", "--no-recurse-submodules", m.URL, m.Target); e != nil {
				return e
			}
		}
		if _, e = r.Run(ctx, child, nil, config, "checkout", "--no-overwrite-ignore", "--no-recurse-submodules", "--detach", m.Target); e != nil {
			return e
		}
	}
	head, e := r.Run(ctx, child, nil, nil, "rev-parse", "HEAD")
	if e != nil || strings.TrimSpace(head) != m.Target {
		return model.Err("SUBMODULE", "子模块未到达指定提交")
	}
	return nil
}
