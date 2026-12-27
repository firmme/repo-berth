package service

import (
	"context"
	"regexp"
	"repo-berth/internal/model"
	"slices"
	"strings"
	"time"
)

var remoteNamePattern = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99}$`)
var githubPathPattern = regexp.MustCompile(`^[a-z0-9-]+/[a-z0-9_.-]+$`)

// ChangeRemote checks the address shown when the editor opened before writing.
func (s *Service) ChangeRemote(id, operation, name, expected, address string) error {
	if !remoteNamePattern.MatchString(name) || strings.Contains(name, "..") || strings.HasSuffix(name, ".") || strings.HasSuffix(name, ".lock") {
		return model.Err("REMOTE_INVALID", "远端名称请使用字母、数字、下划线、点或短横线，不能以短横线或点开头")
	}
	var target string
	switch operation {
	case "add", "edit":
		raw := strings.TrimSpace(address)
		key := remoteKey(raw)
		if !githubPathPattern.MatchString(key) || strings.ContainsAny(raw, "%?#") {
			return model.Err("REMOTE_INVALID", "请输入不含凭据的 GitHub 仓库地址")
		}
		target = "https://github.com/" + key + ".git"
	case "remove":
	default:
		return model.Err("INVALID_OPERATION", "不支持的远端操作")
	}
	c, err := s.checkout(id)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(s.ctx, 30*time.Second)
	defer cancel()
	lock := s.workLock(c.Path)
	if err = lock.Lock(ctx); err != nil {
		return err
	}
	defer lock.Unlock()
	if err = s.validateCheckout(c); err != nil {
		return err
	}
	runner := s.runner()
	current, err := runner.Remotes(ctx, c.Path)
	if err != nil {
		return err
	}
	found := false
	for _, r := range current {
		if r.Name != name {
			continue
		}
		found = true
		if operation == "add" {
			return model.Err("REMOTE_EXISTS", "远端名称已存在")
		}
		if expected == "" || expected != r.URL {
			return model.Err("REMOTE_CHANGED", "地址已变化，请刷新后重试")
		}
	}
	if !found && operation != "add" {
		return model.Err("REMOTE_CHANGED", "远端已移除，请刷新后重试")
	}
	run := func(args ...string) (string, error) { return runner.Run(ctx, c.Path, nil, nil, args...) }
	// Do not replace a rewritten, inherited or multi-destination configuration.
	names, err := run("config", "--null", "--name-only", "--list")
	if err != nil {
		return err
	}
	prefix := "remote." + name + "."
	keys := strings.Split(names, "\x00")
	unsafeConfig := model.Err("REMOTE_INVALID", "存在独立推送地址、多地址或 Git 地址重写，请在外部工具中调整")
	if slices.Contains(keys, prefix+"pushurl") {
		return unsafeConfig
	}
	if found {
		local, e := run("config", "--local", "--null", "--get-all", prefix+"url")
		all, e2 := run("config", "--null", "--get-all", prefix+"url")
		if e != nil || e2 != nil || local != expected+"\x00" || all != local {
			return unsafeConfig
		}
	}
	if target != "" && slices.ContainsFunc(keys, func(k string) bool {
		return strings.HasPrefix(k, "url.") && (strings.HasSuffix(k, ".insteadof") || strings.HasSuffix(k, ".pushinsteadof"))
	}) {
		// Rewrite keys can themselves contain credentials. Keep them off the command line.
		rules, e := run("config", "--null", "--get-regexp", `^url\..*\.(push)?insteadof$`)
		if e != nil {
			return unsafeConfig
		}
		for _, rule := range strings.Split(strings.TrimSuffix(rules, "\x00"), "\x00") {
			_, from, ok := strings.Cut(rule, "\n")
			if !ok || strings.HasPrefix(target, from) {
				return unsafeConfig
			}
		}
	}
	switch operation {
	case "add":
		_, err = run("remote", "add", name, target)
	case "edit":
		_, err = run("remote", "set-url", name, target, "^"+regexp.QuoteMeta(expected)+"$")
	case "remove":
		_, err = run("remote", "remove", name)
	}
	if err != nil {
		return err
	}
	partial := model.Err("REMOTE_REFRESH", "Git 配置已写入，但无法刷新仓库信息，请重新导入本地副本")
	updated, err := runner.Remotes(ctx, c.Path)
	if err != nil {
		return partial
	}
	rs := []model.CheckoutRemote{}
	verified := operation == "remove"
	for _, r := range updated {
		if r.Name == name {
			verified = target != "" && r.URL == target && r.PushURL == target
		}
		rs = append(rs, model.CheckoutRemote{Name: r.Name, URL: safeRemote(r.URL), PushURL: safeRemote(r.PushURL)})
	}
	if !verified {
		return partial
	}
	err = s.change(func(st *model.State) error {
		for i := range st.Checkouts {
			checkout := &st.Checkouts[i]
			if checkout.ID != id {
				continue
			}
			checkout.Remotes = reconcileRemotes(checkout.Remotes, rs)
			checkout.RepositoryID = ""
			st.Bindings = slices.DeleteFunc(st.Bindings, func(b model.RepositoryBinding) bool {
				return b.CheckoutID == id && b.Remote == name && (operation != "edit" || remoteKey(b.RemoteURL) != remoteKey(target))
			})
			for j := range st.Bindings {
				b := &st.Bindings[j]
				if b.CheckoutID == id && b.Remote == name {
					b.RemoteURL, b.PushURL = target, target
				}
			}
			associate(st)
			return nil
		}
		return partial
	})
	if err != nil {
		return partial
	}
	return nil
}

// A refresh of the catalog must not clear the guard for an edited remote.
func reconcileRemotes(old, next []model.CheckoutRemote) []model.CheckoutRemote {
	for i, r := range next {
		for _, prev := range old {
			if prev.Name == r.Name {
				next[i].NeedsFetch = prev.NeedsFetch || prev.URL != r.URL
				break
			}
		}
	}
	return next
}
func needsFetch(c model.LocalCheckout, name string) bool {
	for _, r := range c.Remotes {
		if r.Name == name {
			return r.NeedsFetch
		}
	}
	return false
}
func checkTrackingRef(c model.LocalCheckout, ref string) error {
	for _, r := range c.Remotes {
		if r.NeedsFetch && strings.HasPrefix(ref, "refs/remotes/"+r.Name+"/") {
			return fetchRequired()
		}
	}
	return nil
}
func fetchRequired() error {
	return model.Err("FETCH_REQUIRED", "远端地址已变更，请先 Fetch 刷新跟踪分支")
}
func (s *Service) finishRemoteRefresh(id, name, url string) error {
	return s.change(func(st *model.State) error {
		for i := range st.Checkouts {
			c := &st.Checkouts[i]
			if c.ID != id {
				continue
			}
			for j, r := range c.Remotes {
				if r.Name == name && r.URL == url {
					c.Remotes[j].NeedsFetch = false
					return nil
				}
			}
		}
		return model.Err("REMOTE_CHANGED", "远端已变化，请刷新重试")
	})
}
