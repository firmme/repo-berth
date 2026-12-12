import {
  Folders,
  FolderGit2,
  FolderOpen,
  Cloud,
  Clock3,
  Star,
} from "lucide-react";
import { AccountAvatar } from "./components";
import type { State } from "./types";

export function ScopePicker({
  state,
  value,
  onChange,
}: {
  state: State;
  value: string;
  onChange: (value: string) => void;
}) {
  const items = [
    { id: "all", label: "全部仓库", icon: <Folders size={16} /> },
    { id: "local", label: "本地 Git 仓库", icon: <FolderGit2 size={16} /> },
    { id: "cloud", label: "云端仓库", icon: <Cloud size={16} /> },
    { id: "plain", label: "普通目录", icon: <FolderOpen size={16} /> },
    { id: "favorite", label: "收藏", icon: <Star size={16} /> },
    { id: "recent", label: "最近访问", icon: <Clock3 size={16} /> },
    ...state.accounts.map((a) => ({
      id: `account:${a.id}`,
      label: a.login,
      icon: <AccountAvatar account={a} size={20} />,
    })),
  ];
  const selected = items.find((i) => i.id === value) || items[0];
  return (
    <div
      className="scope-picker"
      role="radiogroup"
      aria-label="仓库类型与账号"
      onKeyDown={(e) => {
        const index = items.indexOf(selected);
        const next = {
          ArrowRight: (index + 1) % items.length,
          ArrowLeft: (index + items.length - 1) % items.length,
          Home: 0,
          End: items.length - 1,
        }[e.key];
        if (next === undefined) return;
        e.preventDefault();
        e.currentTarget.querySelectorAll("button")[next]?.focus();
        onChange(items[next].id);
      }}
    >
      {items.map((item) => (
        <button
          type="button"
          key={item.id}
          role="radio"
          aria-label={item.label}
          title={item.label}
          aria-checked={selected === item}
          tabIndex={selected === item ? 0 : -1}
          onClick={() => onChange(item.id)}
        >
          {item.icon}
        </button>
      ))}
    </div>
  );
}
