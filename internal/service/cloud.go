package service

import (
	"context"
	"encoding/base64"
	"net/http"
	"repo-berth/internal/model"
	"strings"
	"time"
)

type cloudReader interface {
	CloudRead(context.Context, string, string, string, string, string, int, any) error
}

func (s *Service) cloudRead(id, account, kind, sha string, page int, out any) error {
	p, ok := s.provider.(cloudReader)
	if !ok {
		return model.Err("PROVIDER", "当前服务不支持代码浏览")
	}
	ctx, cancel := context.WithTimeout(s.ctx, 40*time.Second)
	defer cancel()
	a, e := s.account(account)
	if e != nil {
		return e
	}
	lock := s.accountLock(accountIdentity(a))
	if e = lock.Lock(ctx); e != nil {
		return e
	}
	defer lock.Unlock()
	st, e := s.Snapshot()
	if e != nil {
		return e
	}
	var repo model.RemoteRepository
	for _, r := range st.Repositories {
		if r.ID == id {
			repo = r
			break
		}
	}
	for _, x := range st.Access {
		if x.AccountID == account && x.RepositoryID == id && repo.ID != "" {
			a, e = s.account(account)
			if e != nil {
				return e
			}
			token, e := s.vault.Get(a.CredentialRef)
			if e != nil {
				return e
			}
			e = p.CloudRead(ctx, token, repo.Owner, repo.Name, kind, sha, page, out)
			s.markAuthFailure(account, e)
			return e
		}
	}
	return model.Err("PERMISSION", "请同步仓库或选择有权限的账号")
}

type CloudObject struct {
	SHA string `json:"sha"`
}
type CloudBranch struct {
	Name   string      `json:"name"`
	Commit CloudObject `json:"commit"`
}
type CloudRefs struct {
	Default  string        `json:"default_branch"`
	Branches []CloudBranch `json:"branches"`
}

func (s *Service) CloudBranches(id, account string) (CloudRefs, error) {
	var result CloudRefs
	if err := s.cloudRead(id, account, "repo", "", 1, &result); err != nil {
		return result, err
	}
	result.Branches = []CloudBranch{}
	for page := 1; ; page++ {
		var b []CloudBranch
		if err := s.cloudRead(id, account, "branches", "", page, &b); err != nil {
			return result, err
		}
		result.Branches = append(result.Branches, b...)
		if len(b) < 100 {
			return result, nil
		}
	}
}

type CloudEntry struct {
	Path string `json:"path"`
	Type string `json:"type"`
	Mode string `json:"mode"`
	SHA  string `json:"sha"`
	Size int    `json:"size"`
}
type CloudDirectory struct {
	Tree      []CloudEntry `json:"tree"`
	Truncated bool         `json:"truncated"`
}

func (s *Service) CloudTree(id, account, sha string, root bool) (CloudDirectory, error) {
	var result CloudDirectory
	if root {
		var c struct {
			Tree CloudObject `json:"tree"`
		}
		if e := s.cloudRead(id, account, "commit", sha, 1, &c); e != nil {
			return result, e
		}
		sha = c.Tree.SHA
	}
	e := s.cloudRead(id, account, "tree", sha, 1, &result)
	return result, e
}

type CloudContent struct {
	Kind string `json:"kind"`
	Data string `json:"data"`
}

func (s *Service) CloudFile(id, account, sha string) (CloudContent, error) {
	var b struct {
		Content  string
		Encoding string
		Size     int
	}
	if e := s.cloudRead(id, account, "blob", sha, 1, &b); e != nil {
		return CloudContent{}, e
	}
	if b.Size > maxEditableFile {
		return CloudContent{"notice", "文件超过 2 MiB，请克隆后查看"}, nil
	}
	data, e := base64.StdEncoding.DecodeString(b.Content)
	if e != nil || b.Encoding != "base64" || len(data) != b.Size {
		return CloudContent{}, model.Err("PROVIDER", "云端文件内容不完整")
	}
	mime := http.DetectContentType(data)
	if strings.HasPrefix(mime, "image/") {
		return CloudContent{"image", "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data)}, nil
	}
	text, _, binary := decodeText(data)
	if binary {
		return CloudContent{"notice", "二进制文件，请克隆后查看"}, nil
	}
	if strings.HasPrefix(text, "version https://git-lfs.github.com/spec/v1") {
		return CloudContent{"notice", "Git LFS 指针，未下载实际对象\n" + text}, nil
	}
	return CloudContent{"text", text}, nil
}

type CloudCommit struct {
	SHA    string `json:"sha"`
	Commit struct {
		Message string `json:"message"`
		Author  struct {
			Name string `json:"name"`
			Date string `json:"date"`
		} `json:"author"`
	} `json:"commit"`
}
type CloudChange struct {
	Filename  string `json:"filename"`
	Previous  string `json:"previous_filename"`
	Status    string `json:"status"`
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
	Patch     string `json:"patch"`
}
type CloudDetail struct {
	Files []CloudChange `json:"files"`
	Stats struct {
		Additions int `json:"additions"`
		Deletions int `json:"deletions"`
	} `json:"stats"`
}

func (s *Service) CloudHistory(id, account, sha string, page int) ([]CloudCommit, error) {
	result := []CloudCommit{}
	e := s.cloudRead(id, account, "history", sha, page, &result)
	return result, e
}
func (s *Service) CloudCommitDetail(id, account, sha string, page int) (CloudDetail, error) {
	var result CloudDetail
	e := s.cloudRead(id, account, "detail", sha, page, &result)
	return result, e
}
