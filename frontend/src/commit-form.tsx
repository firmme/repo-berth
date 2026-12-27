import { useState } from "react";
import { Settings2 } from "lucide-react";
import { useUI } from "./ui";
import { api } from "./api";
import type { Checkout, State } from "./types";
import type { Execute } from "./catalog";
import type { effectiveCommitIdentity } from "./local-management";
import { AccountAvatar } from "./components";

export function CommitForm({
  checkout: c,
  state: st,
  profile,
  remote,
  branch,
  configure,
  execute,
  disabled,
  stagedCount,
}: {
  checkout: Checkout;
  state: State;
  profile: ReturnType<typeof effectiveCommitIdentity>;
  remote: string;
  branch?: string;
  configure: () => void;
  execute: Execute;
  disabled: boolean;
  stagedCount: number;
}) {
  const [sending, setSending] = useState(false);
  const draft = useUI((s) => s.commitDrafts[c.id] || ""),
    submission = useUI((s) => s.commitSubmissions[c.id]);
  const split = draft.indexOf("\n");
  const summary = split < 0 ? draft : draft.slice(0, split);
  const description =
    split < 0 ? "" : draft.slice(split + 1).replace(/^\n/, "");
  const writeDraft = (title: string, body: string) =>
    useUI.getState().setCommitDraft(c.id, title + (body ? "\n\n" + body : ""));
  const authorAccounts = new Set(
    st.profiles
      .filter((p) => p.name === profile?.name && p.email === profile?.email)
      .map((p) => p.accountId),
  );
  const authorAccountID =
    profile && "accountId" in profile
      ? profile.accountId
      : authorAccounts.size === 1
        ? [...authorAccounts][0]
        : "";
  const authorAccount = st.accounts.find((a) => a.id === authorAccountID);
  const blocked =
    disabled ||
    sending ||
    !!submission ||
    !stagedCount ||
    !summary.trim() ||
    !profile;
  return (
    <form
      className="desktop-commit"
      onSubmit={(e) => {
        e.preventDefault();
        if (blocked) return;
        void execute(async () => {
          setSending(true);
          try {
            const taskId = await api("CommitChanges", c.id, remote, draft);
            useUI.getState().submitCommitDraft(c.id, taskId, draft);
          } finally {
            setSending(false);
          }
        });
      }}
    >
      <button
        type="button"
        className="commit-identity"
        onClick={configure}
        title={profile ? `${profile.name} <${profile.email}>` : "配置提交身份"}
      >
        {authorAccount ? (
          <AccountAvatar account={authorAccount} size={26} />
        ) : (
          <span className="commit-avatar">
            {profile?.name.slice(0, 2).toUpperCase() || "?"}
          </span>
        )}
        <span>
          {profile?.name || "配置提交身份"}
          <small>{profile?.email || "姓名与邮箱尚未确认"}</small>
        </span>
        <Settings2 size={14} />
      </button>
      <input
        aria-label="提交摘要"
        required
        placeholder="提交摘要（必填）"
        value={summary}
        onChange={(e) => writeDraft(e.target.value, description)}
      />
      <textarea
        aria-label="提交描述"
        placeholder="描述（可选）"
        value={description}
        onChange={(e) => writeDraft(summary, e.target.value)}
        rows={4}
      />
      <div className="commit-caption">
        {!profile ? "请先确认仓库身份" : `${stagedCount} 个文件已暂存`}
      </div>
      <button className="desktop-primary" disabled={blocked}>
        提交到 {branch || "当前分支"}
      </button>
    </form>
  );
}
