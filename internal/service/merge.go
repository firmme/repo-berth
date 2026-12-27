package service

import (
	"context"
	"fmt"
	"os"
	"regexp"
	"strings"

	"repo-berth/internal/gitexec"
	"repo-berth/internal/model"
)

type MergePlan struct {
	Branch string   `json:"branch"`
	Source string   `json:"source"`
	Head   string   `json:"head"`
	Target string   `json:"target"`
	Ahead  int      `json:"ahead"`
	Behind int      `json:"behind"`
	Files  []string `json:"files"`
}

func (s *Service) PreviewMerge(id, ref string) (MergePlan, error) {
	c, e := s.gitCheckout(id)
	if e != nil {
		return MergePlan{}, e
	}
	if e := checkTrackingRef(c, ref); e != nil {
		return MergePlan{}, e
	}
	return s.mergePlan(s.ctx, c.Path, ref)
}
func (s *Service) mergePlan(ctx context.Context, path, ref string) (MergePlan, error) {
	p := MergePlan{Source: ref, Files: []string{}}
	r := s.runner()
	if root, e := r.Root(ctx, path); e != nil || root != path {
		return p, model.Err("REPOSITORY_CHANGED", "仓库根目录已变化，请重新检查本地副本")
	}
	if e := r.RequireIdle(ctx, path); e != nil {
		return p, e
	}
	run := func(args ...string) (string, error) {
		out, e := r.Run(ctx, path, nil, nil, args...)
		return strings.TrimSuffix(out, "\n"), e
	}
	if !strings.HasPrefix(ref, "refs/heads/") && !strings.HasPrefix(ref, "refs/remotes/") {
		return p, model.Err("BRANCH_INVALID", "请选择本地或远程跟踪分支")
	}
	if _, e := run("check-ref-format", ref); e != nil {
		return p, e
	}
	b, e := run("symbolic-ref", "-q", "HEAD")
	if e != nil || b == ref {
		return p, model.Err("BRANCH_INVALID", "请选择其他分支，分离 HEAD 无法合并")
	}
	p.Branch = strings.TrimPrefix(b, "refs/heads/")
	raw, e := run("status", "--porcelain=v1", "-z", "--ignore-submodules=none")
	if e != nil {
		return p, e
	}
	if raw != "" {
		return p, model.Err("WORKTREE_DIRTY", "请先提交或移走未提交的改动和未跟踪文件")
	}
	if p.Head, e = run("rev-parse", "--verify", "HEAD"); e != nil {
		return p, e
	}
	if p.Target, e = run("show-ref", "--verify", "--hash", ref); e != nil {
		return p, e
	}
	counts, e := run("rev-list", "--left-right", "--count", p.Head+"..."+p.Target)
	if e != nil {
		return p, e
	}
	if _, e = fmt.Sscan(counts, &p.Ahead, &p.Behind); e != nil {
		return p, e
	}
	files, e := run("diff", "--name-status", p.Head+"..."+p.Target)
	if e != nil {
		return p, e
	}
	if files != "" {
		p.Files = strings.Split(files, "\n")
	}
	return p, nil
}
func (s *Service) StartMerge(id, remote string, plan MergePlan) (string, error) {
	c, e := s.gitCheckout(id)
	if e != nil {
		return "", e
	}
	identity, e := s.commitIdentity(id, remote)
	if e != nil {
		return "", e
	}
	return s.task("merge", id, func(ctx context.Context, task string) error {
		lock := s.workLock(c.Path)
		if e := lock.Lock(ctx); e != nil {
			return e
		}
		defer lock.Unlock()
		if e := s.validateCheckout(c); e != nil {
			return e
		}
		updated, e := s.checkout(id)
		if e != nil {
			return e
		}
		if e = checkTrackingRef(updated, plan.Source); e != nil {
			return e
		}
		p, e := s.mergePlan(ctx, c.Path, plan.Source)
		if e != nil {
			return e
		}
		current, e := s.commitIdentity(id, remote)
		if e != nil {
			return e
		}
		if current != identity || p.Head != plan.Head || p.Target != plan.Target || p.Branch != plan.Branch {
			return model.Err("MERGE_CHANGED", "分支或身份已变化，请重新预览")
		}
		r := s.runner()
		_, e = r.Run(ctx, c.Path, nil, []string{"user.name=" + current.Name, "user.email=" + current.Email, "submodule.recurse=false", "merge.autoStash=false", "rerere.enabled=false", "commit.gpgSign=false"}, "merge", "--ff", "--no-commit", "--no-edit", "--no-overwrite-ignore", p.Target)
		if e != nil {
			if op, _ := r.Operation(ctx, c.Path); op == "merge" {
				return model.Err("MERGE_CONFLICT", "合并已暂停，请处理冲突后完成合并")
			}
		}
		return e
	})
}

type MergeState struct {
	Operation string   `json:"operation"`
	Files     []string `json:"files"`
	Version   string   `json:"version"`
	Staged    []string `json:"staged"`
}

func (s *Service) MergeStatus(id string) (MergeState, error) {
	c, e := s.gitCheckout(id)
	if e != nil {
		return MergeState{}, e
	}
	r := s.runner()
	m := MergeState{Files: []string{}, Staged: []string{}}
	if root, e := r.Root(s.ctx, c.Path); e != nil || root != c.Path {
		return m, model.Err("REPOSITORY_CHANGED", "仓库根目录已变化，请重新检查本地副本")
	}
	if m.Operation, e = r.Operation(s.ctx, c.Path); e != nil {
		return m, e
	}
	head, e := r.Run(s.ctx, c.Path, nil, nil, "rev-parse", "--verify", "HEAD")
	if e != nil {
		return m, e
	}
	if m.Operation == "merge" {
		target, e := r.Run(s.ctx, c.Path, nil, nil, "rev-parse", "--verify", "MERGE_HEAD")
		if e != nil {
			return m, e
		}
		head += target
	}
	raw, e := r.Run(s.ctx, c.Path, nil, nil, "ls-files", "--stage", "-z")
	if e != nil {
		return m, e
	}
	branch, _ := r.Run(s.ctx, c.Path, nil, nil, "symbolic-ref", "-q", "HEAD")
	m.Version = documentVersion([]byte(m.Operation + branch + head + raw))
	seen := map[string]bool{}
	for _, record := range strings.Split(raw, "\x00") {
		meta, path, ok := strings.Cut(record, "\t")
		if ok && !strings.HasSuffix(meta, " 0") && !seen[path] {
			m.Files = append(m.Files, path)
			seen[path] = true
		}
	}
	staged, e := r.Run(s.ctx, c.Path, nil, nil, "diff", "--cached", "--name-only", "--diff-filter=ACDMRT", "-z")
	if e != nil {
		return m, e
	}
	if staged != "" {
		m.Staged = strings.Split(strings.TrimSuffix(staged, "\x00"), "\x00")
	}
	return m, nil
}
func (s *Service) FinishMerge(id, remote, version, message string, abort bool) error {
	c, e := s.gitCheckout(id)
	if e != nil {
		return e
	}
	lock := s.workLock(c.Path)
	if e := lock.Lock(s.ctx); e != nil {
		return e
	}
	defer lock.Unlock()
	if e = s.validateCheckout(c); e != nil {
		return e
	}
	m, e := s.MergeStatus(id)
	if e != nil {
		return e
	}
	if m.Operation != "merge" || m.Version != version {
		return model.Err("MERGE_CHANGED", "合并状态已改变，请刷新")
	}
	if abort {
		_, e = s.runner().Run(s.ctx, c.Path, nil, []string{"submodule.recurse=false"}, "merge", "--abort")
		return e
	}
	if len(m.Files) > 0 {
		return model.Err("UNMERGED", "仍有冲突未解决")
	}
	p, e := s.commitIdentity(id, remote)
	if e != nil {
		return e
	}
	return s.runner().Commit(s.ctx, c.Path, message, p.Name, p.Email)
}

type Conflict struct {
	Version                string `json:"version"`
	Base                   string `json:"base"`
	Ours                   string `json:"ours"`
	Theirs                 string `json:"theirs"`
	HasOurs                bool   `json:"hasOurs"`
	HasTheirs              bool   `json:"hasTheirs"`
	Content                string `json:"content"`
	Binary                 bool   `json:"binary"`
	External               bool   `json:"external"`
	Missing                bool   `json:"missing"`
	encoding, ending, disk string
}

func (s *Service) ReadConflict(id, file string) (Conflict, error) {
	var d Conflict
	if e := gitexec.ValidFile(file); e != nil {
		return d, e
	}
	c, e := s.gitCheckout(id)
	if e != nil {
		return d, e
	}
	m, e := s.MergeStatus(id)
	if e != nil {
		return d, e
	}
	r := s.runner()
	stages, e := r.Run(s.ctx, c.Path, nil, nil, "ls-files", "-u", "-z", "--", file)
	if e != nil {
		return d, e
	}
	for _, record := range strings.Split(stages, "\x00") {
		meta, path, ok := strings.Cut(record, "\t")
		if !ok || file != path {
			continue
		}
		fields := strings.Fields(meta)
		if len(fields) != 3 {
			continue
		}
		if fields[0] != "100644" && fields[0] != "100755" {
			d.External = true
			return d, nil
		}
		stage := fields[2]
		d.HasOurs = d.HasOurs || stage == "2"
		d.HasTheirs = d.HasTheirs || stage == "3"
		raw, e := r.Run(s.ctx, c.Path, nil, nil, "cat-file", "blob", fields[1])
		if e != nil || len(raw) > maxEditableFile {
			d.External = true
			return d, nil
		}
		text, _, binary := decodeText([]byte(raw))
		d.Binary = d.Binary || binary
		switch stage {
		case "1":
			d.Base = text
		case "2":
			d.Ours = text
		case "3":
			d.Theirs = text
		}
	}
	if !d.HasOurs && !d.HasTheirs {
		return d, model.Err("CONFLICT_CHANGED", "该文件不再冲突，请刷新")
	}
	root, name, e := openWorkingFilePath(c.Path, file)
	if e != nil {
		return d, e
	}
	defer root.Close()
	data, e := readWorkingBytes(root, name, maxEditableFile)
	if os.IsNotExist(e) {
		d.Missing = true
		d.disk = "missing"
	} else if e != nil {
		d.External = true
		return d, nil
	} else {
		d.disk = documentVersion(data)
		var binary bool
		d.Content, d.encoding, binary = decodeText(data)
		d.Binary = d.Binary || binary
		d.ending = detectLineEnding(d.Content)
	}
	d.Version = documentVersion([]byte(m.Version + "\x00" + file + "\x00" + d.disk))
	return d, nil
}

var conflictMarker = regexp.MustCompile("(?m)^(<{7,}|>{7,})([ \t]|\r?$)")

func (s *Service) ResolveConflict(id, file, version, action, content string) error {
	c, e := s.gitCheckout(id)
	if e != nil {
		return e
	}
	lock := s.workLock(c.Path)
	if e := lock.Lock(s.ctx); e != nil {
		return e
	}
	defer lock.Unlock()
	if e = s.validateCheckout(c); e != nil {
		return e
	}
	d, e := s.ReadConflict(id, file)
	if e != nil {
		return e
	}
	if d.External || d.Version != version || version == "" {
		return model.Err("CONFLICT_CHANGED", "文件、分支或暂存区已变化，请刷新后重试")
	}
	root, name, e := openWorkingFilePath(c.Path, file)
	if e != nil {
		return e
	}
	defer root.Close()
	r := s.runner()
	switch action {
	case "ours", "theirs":
		if action == "ours" && !d.HasOurs || action == "theirs" && !d.HasTheirs {
			return model.Err("MISSING_SIDE", "该版本已删除，请确认删除")
		}
		_, e = r.Run(s.ctx, c.Path, nil, nil, "checkout", "--"+action, "--", file)
	case "delete":
		if d.HasOurs && d.HasTheirs {
			return model.Err("INVALID_OPERATION", "双方均保留此文件")
		}
		if !d.Missing {
			e = root.Remove(name)
		}
	case "edit", "draft":
		if d.Binary || d.Missing || len(content) > maxEditableFile || (action == "edit" && conflictMarker.MatchString(content)) {
			return model.Err("UNRESOLVED", "请清理冲突标记并检查文件大小及格式")
		}
		payload, err := encodeText(content, d.encoding, d.ending)
		if err != nil {
			return err
		}
		if len(payload) > maxEditableFile {
			return model.Err("FILE_TOO_LARGE", "编码后超过 2 MiB")
		}
		e = replaceWorkingDocument(root, name, payload, d.disk)
		// Keep unmerged index stages until the user explicitly resolves.
		if action == "draft" {
			return e
		}
	case "mark":
		if !d.Binary && conflictMarker.MatchString(d.Content) {
			return model.Err("UNRESOLVED", "文件中仍有冲突标记")
		}
	default:
		return model.Err("INVALID_OPERATION", "未知冲突操作")
	}
	if e != nil {
		return e
	}
	_, e = r.Run(s.ctx, c.Path, nil, nil, "add", "-A", "--", file)
	return e
}
