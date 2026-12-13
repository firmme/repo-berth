package provider

import (
	"context"
	"fmt"
	"net/url"
	"regexp"
	"repo-berth/internal/model"
)

// CloudRead only accepts object IDs, never a caller-supplied URL or ref expression.
func (g *GitHub) CloudRead(ctx context.Context, token, owner, name, kind, sha string, page int, out any) error {
	if page < 1 || page > 10000 || (sha != "" && !objectID.MatchString(sha)) || owner == "." || owner == ".." || name == "." || name == ".." {
		return model.Err("INVALID_REQUEST", "无效的云端查询")
	}
	base := g.API + "/repos/" + url.PathEscape(owner) + "/" + url.PathEscape(name)
	paging := fmt.Sprintf("?per_page=100&page=%d", page)
	var path string
	switch kind {
	case "repo":
	case "branches":
		path = "/branches" + paging
	default:
		if sha == "" {
			return model.Err("INVALID_REQUEST", "缺少对象编号")
		}
		switch kind {
		case "commit":
			path = "/git/commits/" + sha
		case "tree":
			path = "/git/trees/" + sha
		case "blob":
			path = "/git/blobs/" + sha
		case "history":
			path = "/commits" + paging + "&sha=" + sha
		case "detail":
			path = "/commits/" + sha + paging
		default:
			return model.Err("INVALID_REQUEST", "无效的云端操作")
		}
	}
	return g.request(ctx, "GET", base+path, token, nil, out)
}

var objectID = regexp.MustCompile("^[0-9a-f]{40}$")
