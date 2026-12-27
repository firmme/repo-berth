import { useState, type ReactNode } from "react";
import { Copy, Plus, Check } from "lucide-react";
import { errorMessage } from "./api";
import { Field } from "./components";
import type { Checkout, Repository } from "./types";

type Mode = "add" | "edit" | "remove";
type Remote = Checkout["remotes"][number];

export function RemoteSettings({
  remotes,
  selected,
  repositories,
  selector,
  disabled,
  save,
}: {
  remotes: Remote[];
  selected?: Remote;
  repositories: Repository[];
  selector: ReactNode;
  disabled: boolean;
  save: (
    mode: Mode,
    name: string,
    expected: string,
    address: string,
  ) => Promise<void>;
}) {
  const [mode, setMode] = useState<Mode | null>(remotes.length ? null : "add");
  const [name, setName] = useState("origin");
  const [expected, setExpected] = useState("");
  const [address, setAddress] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const adding = mode === "add";
  const duplicate = adding && remotes.some((r) => r.name === name.trim());
  const query = address.trim().toLowerCase();
  const matches =
    mode && mode !== "remove" && !query.includes("github.com")
      ? repositories
          .filter((r) => (r.owner + "/" + r.name).toLowerCase().includes(query))
          .slice(0, 6)
      : [];
  function start(action: Mode) {
    setError("");
    setCopied(false);
    setMode(action);
    const existing = action === "add" ? undefined : selected;
    setName(
      existing?.name ??
        (["origin", "upstream"].find(
          (n) => !remotes.some((r) => r.name === n),
        ) ||
          ""),
    );
    setExpected(existing?.url || "");
    setAddress(action === "edit" ? existing?.url || "" : "");
  }
  const locked = disabled || saving;
  return (
    <section className="remote-settings" aria-label="远程仓库">
      <div className="remote-row">
        <h3>远程仓库</h3>
        {!mode && (
          <>
            {!!remotes.length && selector}
            <button disabled={locked} onClick={() => start("add")}>
              <Plus size={14} />
              添加远端
            </button>
          </>
        )}
      </div>
      {!mode && selected && (
        <>
          <div className="remote-row">
            <input
              aria-label="当前远程地址"
              readOnly
              value={selected.url}
              onFocus={(e) => e.target.select()}
            />
            <button
              aria-label={copied ? "已复制" : "复制地址"}
              title={copied ? "已复制" : "复制地址"}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(selected.url);
                  setCopied(true);
                  setError("");
                } catch {
                  setError("复制失败，请选中地址手动复制");
                }
              }}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
            </button>
            <button disabled={locked} onClick={() => start("edit")}>
              修改
            </button>
            <button disabled={locked} onClick={() => start("remove")}>
              移除
            </button>
          </div>
          {selected.pushUrl && selected.pushUrl !== selected.url && (
            <small>推送到 {selected.pushUrl}</small>
          )}
        </>
      )}
      {mode && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (locked || duplicate) return;
            setSaving(true);
            setError("");
            try {
              await save(
                mode,
                name.trim(),
                expected,
                mode === "remove" ? "" : address.trim(),
              );
              setMode(null);
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setSaving(false);
            }
          }}
        >
          {mode === "remove" ? (
            <p>
              移除 {name}（{expected}）及其远程跟踪分支？本地分支和 GitHub
              仓库会保留。
            </p>
          ) : (
            <>
              {adding && (
                <Field label="远端名称">
                  <input
                    required
                    maxLength={100}
                    value={name}
                    disabled={saving}
                    onChange={(e) => setName(e.target.value)}
                  />
                </Field>
              )}
              {duplicate && <small role="alert">名称已存在</small>}
              <Field
                label={adding ? "GitHub 仓库" : "修改 " + name + " 的地址"}
              >
                <input
                  autoFocus
                  required
                  autoComplete="off"
                  spellCheck={false}
                  value={address}
                  disabled={saving}
                  placeholder="搜索已同步仓库，或粘贴 GitHub 地址"
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    setAddress(e.target.value);
                    setError("");
                  }}
                />
              </Field>
              {mode === "edit" && address.trim() !== expected && (
                <small>改址后需先 Fetch。新远端不存在的跟踪分支将被清理，本地分支保留。</small>
              )}
              {!!matches.length && (
                <div className="remote-results">
                  {matches.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        setAddress(r.cloneUrl);
                        setError("");
                      }}
                    >
                      {r.owner}/{r.name}
                      {r.private && <small>私有</small>}
                    </button>
                  ))}
                </div>
              )}
              {/^(git@|ssh:)/i.test(query) && (
                <small>将保存为 HTTPS 地址</small>
              )}
            </>
          )}
          <div className="remote-row">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setMode(null);
                setError("");
              }}
            >
              取消
            </button>
            <button
              type="submit"
              className={mode === "remove" ? "danger" : "desktop-primary"}
              disabled={
                locked ||
                duplicate ||
                !name.trim() ||
                (mode !== "remove" && !query)
              }
            >
              {mode === "remove" ? "确认移除" : "保存远端"}
            </button>
          </div>
        </form>
      )}
      {error && <small role="alert">{error}</small>}
    </section>
  );
}
