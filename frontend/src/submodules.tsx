import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderGit2 } from "lucide-react";
import { Modal } from "./components";
import { api, errorMessage } from "./api";
import { refreshWorkingQueries } from "./git-refresh";
import type { State } from "./types";
export type Module = {
  path: string;
  name: string;
  target: string;
  current: string;
  branch: string;
  url: string;
  version: string;
  reason: string;
  state: string;
};
const labels: Record<string, string> = {
  synced: "已同步",
  uninitialized: "未初始化",
  different: "版本不一致",
  dirty: "本地修改",
  conflict: "冲突或操作进行中",
  invalid: "目录异常",
};
export function Submodules({
  id,
  st,
  account,
  close,
  enter,
}: {
  id: string;
  st: State;
  account: string;
  close: () => void;
  enter: (id: string) => void;
}) {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["git", "submodules", id],
    queryFn: () => api("ListSubmodules", id),
    retry: false,
    gcTime: 0,
  });
  const [recursive, set] = useState(false);
  const [accounts, choose] = useState<Record<string, string>>({});
  const [error, fail] = useState("");
  const [pending, wait] = useState(false);
  const [plan, preview] = useState<Module[]>([]);
  const list = q.data || [];
  const task = st.tasks.find((t) => t.kind === "submodules" && t.target === id);
  const failed = list.filter((m) =>
    task?.logs?.some(
      (l) =>
        l.message.startsWith(m.path + " · 失败：") ||
        l.message.startsWith(m.path + " · 跳过："),
    ),
  );
  const busy =
    pending ||
    q.isFetching ||
    (!!task && ["queued", "running"].includes(task.state));
  const run = async (fn: () => Promise<unknown>) => {
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  };
  const prepare = (items: Module[]) =>
    run(async () =>
      preview(
        await api(
          "PreviewSubmoduleUpdate",
          id,
          items.map((m) => m.path),
        ),
      ),
    );
  const start = () =>
    run(async () => {
      await api(
        "UpdateSubmodules",
        id,
        plan.map((m) => ({
          path: m.path,
          version: m.version,
          account: accounts[m.path] ?? account,
        })),
        recursive,
      );
      preview([]);
      await client.invalidateQueries({ queryKey: ["state"] });
    });
  return (
    <Modal
      title="子仓库 · Git Submodule"
      onClose={close}
      closeDisabled={pending}
    >
      <div className="rb-page rb-wide rb-modules">
        <div className="rb-bar">
          <button
            disabled={busy}
            onClick={() => {
              preview([]);
              void q.refetch();
            }}
          >
            刷新
          </button>
          <label>
            <input
              type="checkbox"
              checked={recursive}
              disabled={busy || !!plan.length}
              onChange={(e) => set(e.target.checked)}
            />{" "}
            递归处理多层子模块
          </label>
          <button
            disabled={busy || !list.length || !!plan.length}
            onClick={() => prepare(list)}
          >
            全部初始化 / 更新
          </button>
          {task?.state === "failed" && failed.length > 0 && (
            <button
              disabled={busy || !!plan.length}
              onClick={() => prepare(failed)}
            >
              重试未完成项
            </button>
          )}
          {busy && <span>{task?.progress || "正在读取…"}</span>}
        </div>
        {(error || q.error) && (
          <p role="alert">{error || errorMessage(q.error)}</p>
        )}
        {task && (
          <details key={task.id} open={task.state === "failed"}>
            <summary>最近任务 · {task.error || task.progress}</summary>
            <pre className="rb-list">
              {task.logs?.map((l) => l.message).join("\n")}
            </pre>
          </details>
        )}
        {plan.length > 0 ? (
          <div className="rb-scroll">
            <p>
              按父仓库暂存区记录的提交检出，子仓库将处于分离 HEAD。
              {recursive && "将逐层更新嵌套模块，沿用各自上层选择的账号。"}
            </p>
            {plan.map((m) => (
              <p key={m.path}>
                {m.path} ·{" "}
                {m.reason
                  ? "跳过：" + m.reason
                  : m.state === "synced"
                    ? "已同步"
                    : (m.current.slice(0, 10) || "未初始化") +
                      " → " +
                      m.target.slice(0, 10)}
              </p>
            ))}
            <div className="form-actions">
              <button onClick={() => preview([])}>取消</button>
              <button
                className="primary"
                disabled={
                  busy ||
                  plan.every(
                    (m) => m.reason || (!recursive && m.state === "synced"),
                  )
                }
                onClick={start}
              >
                确认更新
              </button>
            </div>
          </div>
        ) : (
          <div className="rb-scroll">
            {!list.length && !busy && !q.error && <p>当前仓库未记录子模块。</p>}
            {list.map((m) => (
              <section className="rb-module" key={m.path}>
                <div className="rb-bar">
                  <FolderGit2 size={16} />
                  <strong>{m.path}</strong>
                  {m.name !== m.path && m.name}
                  <b>{labels[m.state]}</b>
                  {m.current && (m.branch || "分离 HEAD")}
                </div>
                <p>{m.url || "未识别远程地址"}</p>
                <p title={m.target + " / " + m.current}>
                  父仓库记录 <code>{m.target.slice(0, 12)}</code>　当前{" "}
                  <code>{m.current.slice(0, 12) || "—"}</code>
                </p>
                {m.reason && <p role="alert">{m.reason}</p>}
                <div className="rb-bar">
                  <select
                    aria-label={m.path + " 访问账号"}
                    value={accounts[m.path] ?? account}
                    onChange={(e) =>
                      choose({ ...accounts, [m.path]: e.target.value })
                    }
                  >
                    <option value="">公开访问</option>
                    {st.accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.login}
                      </option>
                    ))}
                  </select>
                  <button
                    disabled={
                      busy || !!m.reason || (!recursive && m.state === "synced")
                    }
                    onClick={() => prepare([m])}
                  >
                    {m.state === "uninitialized" ? "初始化" : "更新到记录版本"}
                  </button>
                  {m.current && (
                    <>
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            const child = await api(
                              "OpenSubmodule",
                              id,
                              m.path,
                            );
                            await client.invalidateQueries({
                              queryKey: ["state"],
                            });
                            enter(child);
                          })
                        }
                      >
                        进入仓库
                      </button>
                      <button
                        onClick={() =>
                          run(() =>
                            api("OpenWorkingPath", id, m.path, "folder"),
                          )
                        }
                      >
                        打开目录
                      </button>
                    </>
                  )}
                  {m.current && m.target !== m.current && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await api("StageFile", id, m.path, true);
                          await refreshWorkingQueries(client, id);
                          await q.refetch();
                        })
                      }
                    >
                      暂存指针变更
                    </button>
                  )}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
export function CloneModules({
  value,
  change,
}: {
  value: number;
  change: (v: number) => void;
}) {
  return (
    <div className="rb-bar">
      <label>
        <input
          type="checkbox"
          checked={value > 0}
          onChange={(e) => change(e.target.checked ? 1 : 0)}
        />{" "}
        同时初始化子模块
      </label>
      <label>
        <input
          type="checkbox"
          disabled={!value}
          checked={value === 2}
          onChange={(e) => change(e.target.checked ? 2 : 1)}
        />{" "}
        递归初始化
      </label>
    </div>
  );
}
