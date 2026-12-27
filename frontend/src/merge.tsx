import { usePendingEdit } from "./close-guard";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "./api";
import { Modal } from "./components";
import { refreshWorkingQueries } from "./git-refresh";
import type { GitStatus } from "./types";

export type Plan = {
  source: string;
  branch: string;
  head: string;
  target: string;
  ahead: number;
  behind: number;
  files: string[];
};
export type Conflict = {
  version: string;
  ours: string;
  theirs: string;
  hasOurs: boolean;
  hasTheirs: boolean;
  base: string;
  content: string;
  external: boolean;
  binary: boolean;
  missing: boolean;
};
export function hasConflicts(status?: GitStatus) {
  return (
    status?.operation === "merge" ||
    !!status?.files.some((f) =>
      ["UU", "AA", "DD", "AU", "UA", "UD", "DU"].includes(f.index + f.worktree),
    )
  );
}
type Props = { id: string; remote: string; close: () => void };
export function MergePreview({
  id,
  remote,
  source,
  close,
}: Props & { source: string }) {
  const q = useQuery({
    queryKey: ["merge-plan", id, source],
    queryFn: () => api("PreviewMerge", id, source),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const [error, fail] = useState("");
  const [busy, set] = useState(false);
  const plan = q.data;
  return (
    <Modal title="合并到当前分支" onClose={close} closeDisabled={busy}>
      {q.isPending && <p>正在预览合并…</p>}
      {(error || q.error) && (
        <p role="alert">{error || errorMessage(q.error)}</p>
      )}
      {plan && (
        <>
          <h3>
            {source.replace(/^refs\/(heads|remotes)\//, "")} (
            {plan.target.slice(0, 8)}) → {plan.branch} ({plan.head.slice(0, 8)})
          </h3>
          <p>
            当前分支独有 {plan.ahead} 次提交，合入 {plan.behind} 次提交。
            {!plan.behind
              ? "已是最新。"
              : plan.ahead
                ? "合并后请检查变更并完成提交。"
                : "将快进到来源提交。"}
          </p>
          <details open>
            <summary>来源分支相对共同祖先的改动 · {plan.files.length}</summary>
            <pre className="rb-list">{plan.files.join("\n")}</pre>
          </details>
          <div className="form-actions">
            <button onClick={close}>取消</button>
            <button
              className="primary"
              disabled={busy || !plan.behind || q.isFetching}
              onClick={async () => {
                set(true);
                try {
                  await api("StartMerge", id, remote, plan);
                  close();
                } catch (e) {
                  fail(errorMessage(e));
                  set(false);
                }
              }}
            >
              确认合并
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
// Parse only complete Git markers, retaining the surrounding lines verbatim.
export function blocks(text: string) {
  const result: {
    start: number;
    end: number;
    ours: string;
    theirs: string;
    base?: string;
  }[] = [];
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) || [];
  let offset = 0,
    start = -1,
    ours = "",
    theirs = "",
    base: string | undefined,
    size = 0,
    part = 0;
  for (const line of lines) {
    const open = /^(<{7,})(?: |\r?$)/.exec(line.replace(/\n$/, ""));
    if (open) {
      start = offset;
      size = open[1].length;
      part = 1;
      ours = theirs = "";
      base = undefined;
    } else if (part === 1 && line.startsWith("|".repeat(size))) {
      part = 2;
      base = "";
    } else if (
      (part === 1 || part === 2) &&
      line.trimEnd() === "=".repeat(size)
    ) {
      part = 3;
    } else if (part === 3 && line.startsWith(">".repeat(size))) {
      result.push({ start, end: offset + line.length, ours, theirs, base });
      part = 0;
    } else if (part === 1) ours += line;
    else if (part === 2) base += line;
    else if (part === 3) theirs += line;
    offset += line.length;
  }
  return result;
}
export function MergeDesk({ id, remote, close }: Props) {
  const client = useQueryClient();
  const [selected, pick] = useState("");
  const [message, write] = useState("合并分支");
  const [busy, set] = useState(false);
  const [error, fail] = useState("");
  const dirty = useRef(false);
  const leave = () =>
    !busy && (!dirty.current || window.confirm("放弃尚未保存的冲突编辑？"));
  const [epoch, bump] = useState(0);
  const q = useQuery({
    queryKey: ["merge-state", id, epoch],
    queryFn: () => api("MergeStatus", id),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
  });
  const state = q.data;
  const file = state?.files.includes(selected) ? selected : state?.files[0];
  const merge = state?.operation === "merge";
  async function run(action: () => Promise<void>, exit = false) {
    set(true);
    fail("");
    try {
      await action();
      dirty.current = false;
      await refreshWorkingQueries(client, id, true);
      if (exit) close();
      else bump((v) => v + 1);
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      set(false);
    }
  }
  return (
    <Modal
      title={merge ? "合并与冲突处理" : "冲突文件"}
      onClose={() => {
        if (leave()) close();
      }}
      closeDisabled={busy}
    >
      <div className="rb-page rb-wide">
        <div className="rb-bar">
          <strong>待解决 {state?.files.length ?? "…"}</strong>
          <button
            disabled={busy}
            onClick={() => {
              if (leave()) {
                dirty.current = false;
                bump((v) => v + 1);
                fail("");
              }
            }}
          >
            刷新
          </button>
          {merge ? (
            <>
              <input
                placeholder="合并提交说明"
                value={message}
                onChange={(e) => write(e.target.value)}
              />
              <button
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      "中止当前合并？本次冲突处理和合并产生的修改可能丢失。",
                    )
                  )
                    void run(
                      () =>
                        api(
                          "FinishMerge",
                          id,
                          remote,
                          state!.version,
                          "",
                          true,
                        ),
                      true,
                    );
                }}
              >
                中止合并
              </button>
              <button
                className="primary"
                disabled={busy || !!file || !message.trim()}
                onClick={() =>
                  run(
                    () =>
                      api(
                        "FinishMerge",
                        id,
                        remote,
                        state!.version,
                        message,
                        false,
                      ),
                    true,
                  )
                }
              >
                完成合并
              </button>
            </>
          ) : (
            state && (
              <span>
                {state.operation || "工作区"} · 解决后请在外部 Git
                工具继续或中止原操作
              </span>
            )
          )}
        </div>
        {(q.error || error) && (
          <p role="alert">{error || errorMessage(q.error)}</p>
        )}
        <div className="rb-columns">
          <aside>
            <h4>冲突文件</h4>
            {state?.files.map((f) => (
              <button
                key={f}
                aria-pressed={file === f}
                onClick={() => {
                  if (f !== file && leave()) {
                    dirty.current = false;
                    pick(f);
                    fail("");
                  }
                }}
              >
                {f}
              </button>
            ))}
            <h4>已暂存 · {state?.staged.length}</h4>
            {state?.staged.map((f) => (
              <p key={f}>{f}</p>
            ))}
          </aside>
          {file ? (
            <Editor
              key={file + epoch}
              {...{ id, file, busy, run, dirty }}
              rebase={state?.operation === "rebase"}
            />
          ) : (
            <p>{state ? "冲突已清空，请检查暂存列表。" : "正在读取索引…"}</p>
          )}
        </div>
      </div>
    </Modal>
  );
}
function Editor({
  id,
  file,
  busy,
  run,
  dirty,
  rebase,
}: {
  id: string;
  file: string;
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
  dirty: { current: boolean };
  rebase: boolean;
}) {
  const q = useQuery({
    queryKey: ["conflict", id, file],
    queryFn: () => api("ReadConflict", id, file),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const d = q.data;
  const [edit, write] = useState<string>();
  const [index, move] = useState(0);
  const text = edit ?? d?.content?.replace(/\r\n?/g, "\n") ?? "";
  usePendingEdit(edit !== undefined, {
    path: file, busy, conflict: true,
    save: async () => {
      await api("ResolveConflict", id, file, d!.version, "draft", text);
      dirty.current = false;
      write(undefined);
      await q.refetch();
    },
  });
  const hunks = blocks(text);
  const n = Math.min(index, hunks.length - 1);
  const h = hunks[n];
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (h && area.current) {
      area.current.setSelectionRange(h.start, h.end);
      area.current.scrollTop = Math.max(
        0,
        (text.slice(0, h.start).split("\n").length - 3) * 20,
      );
    }
  }, [n, file, q.data]);
  function change(value: string) {
    dirty.current = true;
    write(value);
  }
  function replace(value: string) {
    change(text.slice(0, h.start) + value + text.slice(h.end));
  }
  const resolve = (action: string) => {
    if (
      action !== "edit" &&
      !window.confirm(
        "确认按所选版本处理并暂存 " + file + "？将放弃未保存的编辑。",
      )
    )
      return;
    void run(() =>
      api(
        "ResolveConflict",
        id,
        file,
        d!.version,
        action,
        action === "edit" ? text : "",
      ),
    );
  };
  const left = rebase ? "变基目标（已重放部分）" : "当前版本";
  const right = rebase ? "正在重放的提交" : "传入版本";
  return (
    <main>
      <div className="rb-bar">
        <strong>{file}</strong>
        <button
          onClick={() =>
            api("OpenWorkingPath", id, file, "editor").catch((e) =>
              window.alert(errorMessage(e)),
            )
          }
        >
          外部编辑器
        </button>
      </div>
      {q.error && <p role="alert">{errorMessage(q.error)}</p>}
      {d?.external ? (
        <p>特殊类型或超大文件，请在外部 Git 工具中处理并暂存，然后刷新。</p>
      ) : (
        d && (
          <>
            <div className="rb-bar">
              {d.hasOurs && (
                <button disabled={busy} onClick={() => resolve("ours")}>
                  整文件采用{left}
                </button>
              )}
              {d.hasTheirs && (
                <button disabled={busy} onClick={() => resolve("theirs")}>
                  整文件采用{right}
                </button>
              )}
              {(!d.hasOurs || !d.hasTheirs) && (
                <button disabled={busy} onClick={() => resolve("delete")}>
                  确认删除
                </button>
              )}
              <button
                disabled={busy || edit !== undefined}
                onClick={() => resolve("mark")}
              >
                按磁盘内容标记解决
              </button>
            </div>
            {d.binary || d.missing ? (
              <p>
                {d.binary ? "二进制文件" : "工作区文件已删除"}
                ，请选择整文件处理方式。
              </p>
            ) : (
              <>
                <div className="rb-sides">
                  {[left, right].map((label, i) => (
                    <section key={label}>
                      <b>{label}</b>
                      <pre>
                        {i ? (h?.theirs ?? d.theirs) : (h?.ours ?? d.ours)}
                      </pre>
                    </section>
                  ))}
                </div>
                <details>
                  <summary>共同祖先</summary>
                  <pre className="rb-list">{h?.base ?? d.base}</pre>
                </details>
                {h && (
                  <div className="rb-bar">
                    <button disabled={n <= 0} onClick={() => move(n - 1)}>
                      上一块
                    </button>
                    {n + 1}/{hunks.length}
                    <button
                      disabled={n >= hunks.length - 1}
                      onClick={() => move(n + 1)}
                    >
                      下一块
                    </button>
                    <button onClick={() => replace(h.ours)}>采用左侧</button>
                    <button onClick={() => replace(h.theirs)}>采用右侧</button>
                    <button onClick={() => replace(h.ours + h.theirs)}>
                      同时保留
                    </button>
                  </div>
                )}
                <textarea
                  className="rb-result"
                  ref={area}
                  aria-label="合并结果"
                  spellCheck={false}
                  wrap="off"
                  value={text}
                  disabled={busy}
                  onChange={(e) => change(e.target.value)}
                />
                <div className="rb-bar">
                  {edit !== undefined ? "未保存 · " : ""}剩余 {hunks.length} 块
                  <button
                    className="primary"
                    disabled={busy || !!hunks.length}
                    onClick={() => resolve("edit")}
                  >
                    保存并标记解决
                  </button>
                </div>
              </>
            )}
          </>
        )
      )}
    </main>
  );
}
