import { Fragment, lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  File,
  Folder,
  FolderOpen,
  GitCommitHorizontal,
  RefreshCw,
} from "lucide-react";
import { api, errorMessage } from "./api";
import { detectLanguage, highlightCode } from "./highlight";
import { DiffViewer, SplitDiffView } from "./diff-view";
import type { State, Repository } from "./types";
const Markdown = lazy(() => import("react-markdown"));

export type Entry = {
  path: string;
  type: string;
  sha: string;
  size: number;
  mode: string;
};
export type Change = {
  filename: string;
  previous_filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string;
};
export type Revision = {
  sha: string;
  commit: { message: string; author: { name: string; date: string } };
};
type Scope = { id: string; account: string; sha: string };
function Result({
  q,
}: {
  q: { isFetching: boolean; error: unknown; refetch: () => unknown };
}) {
  if (q.isFetching) return <p>正在读取…</p>;
  if (q.error)
    return (
      <p role="alert">
        {errorMessage(q.error)}{" "}
        <button onClick={() => q.refetch()}>重试</button>
      </p>
    );
  return null;
}
export function Cloud({
  repo,
  st,
  initial,
  clone,
  back,
}: {
  repo: Repository;
  st: State;
  initial: string;
  clone: (account: string) => void;
  back?: () => void;
}) {
  const accounts = st.accounts.filter(
    (a) =>
      a.status !== "auth_required" &&
      st.access.some((x) => x.repositoryId === repo.id && x.accountId === a.id),
  );
  const [choice, pick] = useState(initial);
  const account =
    (accounts.find((a) => a.id === choice) || accounts[0])?.id || "";
  const [branch, select] = useState("");
  const [history, toggle] = useState(false);
  const [snapshot, inspect] = useState("");
  const id = repo.id;
  const q = useQuery({
    queryKey: ["cloud", id, account, "branches"],
    queryFn: () => api("CloudBranches", id, account),
    enabled: !!account,
    staleTime: 60000,
    retry: false,
  });
  const refs = q.isError ? [] : q.data?.branches || [];
  const ref =
    refs.find((b) => b.name === branch) ||
    refs.find((b) => b.name === q.data?.default_branch) ||
    refs[0];
  const sha = ref && (snapshot || ref.commit.sha);
  return (
    <section className="rb-page">
      <div className="rb-bar rb-cloud-toolbar">
        <strong>
          {repo.owner}/{repo.name}
        </strong>
        <select
          title={accounts.find((a) => a.id === account)?.login}
          aria-label="云端访问账号"
          value={account}
          onChange={(e) => {
            pick(e.target.value);
            inspect("");
            select("");
          }}
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.login}
            </option>
          ))}
        </select>
        <select
          title={ref?.name}
          aria-label="云端分支"
          value={ref?.name || ""}
          onChange={(e) => {
            select(e.target.value);
            inspect("");
          }}
        >
          {refs.map((b) => (
            <option key={b.name}>{b.name}</option>
          ))}
        </select>
        <button aria-pressed={!history} onClick={() => toggle(false)}>
          代码
        </button>
        <button
          aria-pressed={history}
          onClick={() => {
            inspect("");
            toggle(true);
          }}
        >
          提交历史
        </button>
        {snapshot && (
          <button onClick={() => inspect("")}>
            {snapshot.slice(0, 8)} · 返回分支
          </button>
        )}
        <button title="刷新云端" onClick={() => q.refetch()}>
          <RefreshCw size={14} />
        </button>
        <span style={{ flex: 1 }} />
        {back && <button onClick={back}>返回本地</button>}
        <button onClick={() => api("OpenRepository", id)}>GitHub</button>
        <button
          className="primary"
          disabled={!account}
          onClick={() => clone(account)}
        >
          克隆到本地
        </button>
      </div>
      {!account ? <p>请先同步有权限的账号。</p> : <Result q={q} />}
      {q.data && !q.isError && !ref && <p>空仓库，尚无提交。</p>}
      {sha &&
        account &&
        (history ? (
          <History
            key={account + sha}
            {...{ id, account, sha }}
            browse={(s) => {
              inspect(s);
              toggle(false);
            }}
          />
        ) : (
          <Tree key={account + sha} {...{ id, account, sha }} />
        ))}
    </section>
  );
}
const cache = { staleTime: Infinity, retry: false };
type DirectoryProps = Scope & {
  parents: Entry[];
  filter: string;
  expanded: Set<string>;
  expand: (v: Set<string>) => void;
  go: (d: Entry[], f?: Entry) => void;
  path: string;
};
function Directory(props: DirectoryProps) {
  const { id, account, sha, parents, filter, expanded, expand, go, path } =
    props;
  const tree = parents.at(-1)?.sha || sha;
  const q = useQuery({
    ...cache,
    queryKey: ["cloud", id, account, "tree", tree],
    queryFn: () => api("CloudTree", id, account, tree, !parents.length),
  });
  const entries = [...(q.data?.tree || [])].sort(
    (a, b) =>
      Number(b.type === "tree") - Number(a.type === "tree") ||
      a.path.localeCompare(b.path),
  );
  return (
    <>
      <Result q={q} />
      {q.data?.truncated && <p>目录过大，列表不完整。</p>}
      {entries.map((f) => {
        const next = [...parents, f];
        const key = next.map((n) => n.path).join("/");
        const directory = f.type === "tree";
        const shown = expanded.has(key);
        if (!shown && !f.path.toLowerCase().includes(filter.toLowerCase()))
          return null;
        return (
          <Fragment key={key}>
            <button
              style={{ paddingLeft: 8 + parents.length * 14 }}
              aria-expanded={directory ? shown : undefined}
              aria-pressed={key === path}
              onClick={() => {
                if (!directory) {
                  go(parents, f);
                  return;
                }
                const copy = new Set(expanded);
                if (shown) copy.delete(key);
                else copy.add(key);
                expand(copy);
                go(shown ? parents : next);
              }}
            >
              {directory ? (
                shown ? (
                  <FolderOpen size={15} />
                ) : (
                  <Folder size={15} />
                )
              ) : f.type === "commit" ? (
                <GitCommitHorizontal size={15} />
              ) : (
                <File size={15} />
              )}
              {f.path}
            </button>
            {shown && directory && <Directory {...props} parents={next} />}
          </Fragment>
        );
      })}
    </>
  );
}
function Tree({ id, account, sha }: Scope) {
  const [dirs, setDirs] = useState<Entry[]>([]);
  const [selected, open] = useState<Entry>();
  const [filter, search] = useState("");
  const [expanded, expand] = useState(new Set<string>());
  const file = useQuery({
    ...cache,
    queryKey: ["cloud", id, account, "blob", selected?.sha],
    queryFn: () => api("CloudFile", id, account, selected!.sha),
    enabled: selected?.type === "blob" && selected.size <= 2097152,
  });
  const [raw, setRaw] = useState(false);
  const path = (selected ? [...dirs, selected] : dirs).map((x) => x.path).join("/");
  const go = (next: Entry[], item?: Entry) => {
    setDirs(next);
    open(item);
    search("");
  };
  const ancestor = (next: Entry[]) => {
    go(next);
    expand(
      new Set(
        next.map((_, i) =>
          next
            .slice(0, i + 1)
            .map((n) => n.path)
            .join("/"),
        ),
      ),
    );
  };
  const data = file.data;
  const lang = detectLanguage(path);
  return (
    <div className="rb-columns">
      <aside>
        <input
          placeholder="搜索已展开的目录…"
          value={filter}
          onChange={(e) => search(e.target.value)}
        />
        <Directory
          {...{ id, account, sha, filter, expanded, expand, go, path }}
          parents={[]}
        />
      </aside>
      <main>
        <div className="rb-bar">
          <nav className="rb-breadcrumb" aria-label="仓库路径">
            <button type="button" aria-current={path ? undefined : "location"} onClick={() => ancestor([])}>根目录</button>
            {dirs.map((d, i) => (
              <Fragment key={i}>
                <span aria-hidden="true">/</span>
                <button type="button" aria-current={!selected && i === dirs.length - 1 ? "location" : undefined} onClick={() => ancestor(dirs.slice(0, i + 1))}>
                  {d.path}
                </button>
              </Fragment>
            ))}
            {selected && (
              <>
                <span aria-hidden="true">/</span>
                <span aria-current="location">{selected.path}</span>
              </>
            )}
          </nav>
          {path && (
            <button onClick={() => navigator.clipboard.writeText(path)}>
              复制路径
            </button>
          )}
          {data?.kind === "text" && (
            <>
              <button onClick={() => navigator.clipboard.writeText(data.data)}>
                复制代码
              </button>
              {lang === "markdown" && (
                <button onClick={() => setRaw(!raw)}>
                  {raw ? "预览" : "源码"}
                </button>
              )}
            </>
          )}
        </div>
        <div className="rb-scroll">
          {!selected ? (
            <p>选择文件查看内容 · {sha.slice(0, 8)}</p>
          ) : selected.type === "commit" ? (
            <p>子模块 · {selected.sha}</p>
          ) : selected.size > 2097152 ? (
            <p>文件超过 2 MiB，请克隆后查看。</p>
          ) : (
            <>
              <Result q={file} />
              {data &&
                (data.kind === "image" ? (
                  <img alt={path} src={data.data} />
                ) : data.kind === "text" && lang === "markdown" && !raw ? (
                  <article>
                    <Suspense fallback="加载预览…">
                      <Markdown
                        skipHtml
                        components={{
                          img: ({ alt }) => <span>{alt}</span>,
                          a: ({ children }) => <span>{children}</span>,
                        }}
                      >
                        {data.data}
                      </Markdown>
                    </Suspense>
                  </article>
                ) : (
                  <pre className="rb-source">
                    <code
                      dangerouslySetInnerHTML={{
                        __html: highlightCode(data.data, lang),
                      }}
                    />
                  </pre>
                ))}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
function Pages({
  page,
  set,
  more,
}: {
  page: number;
  set: (n: number) => void;
  more: boolean;
}) {
  return page === 1 && !more ? null : (
    <div className="rb-bar">
      <button disabled={page === 1} onClick={() => set(page - 1)}>
        上一页
      </button>
      {page}
      <button disabled={!more} onClick={() => set(page + 1)}>
        下一页
      </button>
    </div>
  );
}
function History({
  id,
  account,
  sha,
  browse,
}: Scope & { browse: (s: string) => void }) {
  const [page, set] = useState(1);
  const [hash, pick] = useState("");
  const q = useQuery({
    ...cache,
    queryKey: ["cloud", id, account, "history", sha, page],
    queryFn: () => api("CloudHistory", id, account, sha, page),
  });
  const commit = q.data?.find((c) => c.sha === hash) || q.data?.[0];
  return (
    <div className="rb-columns">
      <aside>
        <Result q={q} />
        {q.data?.map((c) => (
          <button
            className="rb-revision"
            key={c.sha}
            aria-pressed={commit === c}
            onClick={() => pick(c.sha)}
          >
            <strong>{c.commit.message.split("\n")[0]}</strong>
            <small>
              {c.sha.slice(0, 8)} · {c.commit.author.name} ·{" "}
              {new Date(c.commit.author.date).toLocaleDateString()}
            </small>
          </button>
        ))}
        <Pages page={page} set={set} more={q.data?.length === 100} />
      </aside>
      {commit && (
        <Detail key={commit.sha} {...{ id, account, browse, commit }} />
      )}
    </div>
  );
}
function Detail({
  id,
  account,
  commit,
  browse,
}: {
  id: string;
  account: string;
  commit: Revision;
  browse: (s: string) => void;
}) {
  const sha = commit.sha;
  const [page, set] = useState(1);
  const [name, select] = useState("");
  const [split, toggle] = useState(false);
  const q = useQuery({
    ...cache,
    queryKey: ["cloud", id, account, "detail", sha, page],
    queryFn: () => api("CloudCommitDetail", id, account, sha, page),
  });
  const files = q.data?.files || [];
  const file = files.find((f) => f.filename === name) || files[0];
  const stats = q.data?.stats;
  return (
    <main>
      <div className="rb-bar">
        <strong title={commit.commit.message}>
          {sha.slice(0, 8)} · {commit.commit.message.split("\n")[0]}
        </strong>
        {stats && (
          <span>
            +{stats.additions} −{stats.deletions}
          </span>
        )}
        <button onClick={() => browse(sha)}>浏览此版本</button>
      </div>
      <Result q={q} />
      <div className="rb-bar">
        <select
          aria-label="改动文件"
          value={file?.filename || ""}
          onChange={(e) => select(e.target.value)}
        >
          {files.map((f) => (
            <option key={f.filename} value={f.filename}>
              {f.status} · {f.previous_filename && f.previous_filename + " → "}
              {f.filename} (+{f.additions} −{f.deletions})
            </option>
          ))}
        </select>
        <button onClick={() => toggle(!split)}>
          {split ? "单栏" : "双栏"}
        </button>
        <Pages page={page} set={set} more={files.length === 100 && page < 30} />
      </div>
      {page === 30 && files.length === 100 && (
        <p>文件列表可能不完整，请克隆查看。</p>
      )}
      {file?.patch ? (
        <>
          {file.patch.split("\n").filter((l) => /^[+-]/.test(l)).length !==
            file.additions + file.deletions && <p>GitHub 返回的差异不完整。</p>}
          {split ? (
            <SplitDiffView
              text={file.patch}
              language={detectLanguage(file.filename)}
              wordWrap={false}
            />
          ) : (
            <DiffViewer
              key={file.filename}
              text={file.patch}
              stats={file}
              fileCount={1}
              showFileHeaders={false}
            />
          )}
        </>
      ) : (
        q.data && <p>无文本差异或 GitHub 未返回完整补丁，请克隆后查看。</p>
      )}
    </main>
  );
}
