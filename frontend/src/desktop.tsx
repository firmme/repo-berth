import { displayRepositoryPath } from "./repository-path";
import { useEffect, useMemo, useRef, useState, type ReactNode, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  GitBranch,
  RefreshCw,
  ArrowDown,
  ArrowUp,
  FolderGit2,
  FolderOpen,
  Code2,
  ExternalLink,
  Search,
  UsersRound,
  Plus,
  Check,
  X,
  Settings2,
  GitCommitHorizontal,
  Columns2,
  Clock3,
  Star,
  Activity,
  FileText,
  ArrowLeft,
  Minus,
  Square,
  Github,
  Folder,
  Files,
  FilePlus2,
  Pencil,
  EyeOff,
  Trash2,
  Copy,
  Scissors,
  ClipboardPaste,
  FolderPlus,
  Terminal,
  Image as ImageIcon,
  Music,
  Video,
  FileQuestion,
  Eye,
  WrapText,
  Save,
  Download,
  Info,
  Palette,
  Share2,
  Sun,
  Moon,
  Monitor,
  AlertTriangle,
} from "lucide-react";
import { version } from "../package.json";
import { api, errorMessage, isDesktop, onAppActivated, onStateChanged } from "./api";
import {
  emptyState,
  type State,
  type Checkout,
  type FileStatus,
  type GitStatus,
  type Task,
  type RemoteCheck,
  type LineEndingRisk,
  type WorkingFileInfo,
  type WorkingFilePreview,
  type CommitBinaryDiff,
  type Branch,
  type Commit,
} from "./types";
import { rowsFromState, filterRows, type Execute, type Row } from "./catalog";
import { useUI } from "./ui";
import { useTaskUpdates } from "./task-updates";
import {
  LANGUAGES,
  detectLanguage,
  highlightCode,
  languageLabel,
  type LanguageId,
} from "./highlight";
import {
  Modal,
  Field,
  ErrorNotice,
  Loading,
  AccountAvatar,
  RepositoryMark,
  ActionRow,
} from "./components";
import { DiffViewer, SplitDiffView, diffStats, diffChangeKind } from "./diff-view";
import { MergeDesk, MergePreview, hasConflicts } from "./merge";
import { Submodules } from "./submodules";
import { Cloud } from "./cloud";
import { BranchTreeView } from "./branch-tree";
import { commitPills } from "./commit-labels";
import {
  BinaryDiffPane,
  CommitMediaPreview,
  FilePreviewPane,
  FileStatusBar,
} from "./file-preview";
import {
  absoluteWorkingPath,
  buildFileTree,
  fileStats,
  findTreeNode,
  flattenTree,
  hasStaged,
  hasUnstaged,
  parentPath,
  treeStats,
  type FileTreeNode,
} from "./file-tree";
export { DiffViewer } from "./diff-view";
import { RemoteSettings } from "./remote-settings";
import { ScopePicker } from "./scope-picker";
import { AccountsView, SettingsView } from "./settings";
import { Worktree } from "./worktree";
import { NoticesView } from "./notices";
import { BindingModal, CloneForm, CloneURLForm, ShareForm } from "./repository";
import { ImportModal, TaskRow, TaskToast, taskNames } from "./workspace-tools";
import {
  CheckoutIdentity,
  LocalManagement,
  effectiveCommitIdentity,
  resolveAccessAccount,
  githubRepositoryPath,
} from "./local-management";

type Popup =
  | ""
  | "repositories"
  | "branches"
  | "network"
  | "accounts"
  | "file"
  | "edit"
  | "view"
  | "repository"
  | "branch"
  | "update"
  | "help";
type Panel =
  | ""
  | "accounts"
  | "settings"
  | "repository"
  | "binding"
  | "import"
  | "clone"
  | "clone-url"
  | "local-management"
  | "forget"
  | "share"
  | "about"
  | "notices";
type MenuNode = {
  label: string;
  action?: () => void;
  disabled?: boolean;
  hidden?: boolean;
  checked?: boolean;
  nativeAction?: string;
  children?: {
    label: string;
    action: () => void;
    checked?: boolean;
    nativeAction?: string;
  }[];
};
export default function Desktop() {
  const client = useQueryClient(),
    ui = useUI();
  const [popup, setPopup] = useState<Popup>(""),
    [panel, setPanel] = useState<Panel>("");
  const customTitlebar = isDesktop && navigator.userAgent.includes("Windows");
  const nativeMenubar =
    isDesktop && /Macintosh|Mac OS X/.test(navigator.userAgent);
  const windowCommand = (command: "Minimise" | "ToggleMaximise" | "Close") => {
    void import("@wailsio/runtime").then(({ Window }) => Window[command]());
  };
  const [copyID, setCopyID] = useState(""),
    [remoteChoices, setRemoteChoices] = useState<Record<string, string>>({});
  const [networkRequest, setNetworkRequest] = useState<{
    checkoutId: string;
    operation: string;
  }>();
  const checkRemoteUpdateRef = useRef<() => void>(() => {});
  const [cloneID, setCloneID] = useState(""),
    [cloneRequest, setCloneRequest] = useState<Task["cloneRequest"]>();
  const [theme, setTheme] = useState<"system" | "light" | "dark">(() => {
    const saved = localStorage.getItem("repo-berth-theme");
    return saved === "light" || saved === "dark" ? saved : "system";
  });
  const [wordWrap, setWordWrap] = useState(
    () => localStorage.getItem("repo-berth-wrap") === "true",
  );
  const [tab, setTab] = useState<"changes" | "history">("changes");
  const [error, setError] = useState(""),
    [pendingOperations, setPendingOperations] = useState(0),
    [repositorySearch, setRepositorySearch] = useState("");
  const [branchSearch, setBranchSearch] = useState(""),
    [newBranch, setNewBranch] = useState(""),
    [collapsedBranchFolders, setCollapsedBranchFolders] = useState<Set<string>>(
      new Set(),
    );
  const nativeCommands = useRef<Record<string, () => void>>({});
  const {
    data: st = emptyState,
    isPending: loading,
    isError,
  } = useQuery({
    queryKey: ["state"],
    queryFn: () => api("Snapshot"),
    refetchInterval: isDesktop ? 15000 : false,
  });
  const rows = useMemo(() => rowsFromState(st), [st]);
  const [cloudID, setCloudID] = useState("");
  const selected =
    rows.find((r) => r.id === cloudID && r.repository) ||
    rows.find((r) => r.checkouts.some((c) => c.id === copyID)) ||
    rows.find((r) => r.id === ui.selected);
  const [cloudAccount, setCloudAccount] = useState("");
  const cloud = selected?.id === cloudID ? selected : undefined;
  const browseCloud = (row: Row) => {
    if (!canLeaveWorktree.current()) return;
    setCloudAccount(
      scope.startsWith("account:") ? scope.slice(8) : account?.id || "",
    );
    setCloudID(row.id);
    setPopup("");
  };
  const checkout = cloud
    ? undefined
    : selected?.checkouts.find((c) => c.id === copyID) ||
      selected?.checkouts[0];
  const canLeaveWorktree = useRef(() => true);
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || loading || ui.selected) return;
    restored.current = true;
    const used = rows.filter((r) => r.lastOpened && r.checkouts.length);
    if (!used.length) return;
    const row = used.reduce((a, b) =>
      b.lastOpened > a.lastOpened ? b : a,
    );
    const copy = row.checkouts.reduce(
      (a, b) => ((b.lastOpened || "") > (a.lastOpened || "") ? b : a),
      row.checkouts[0],
    );
    ui.set({ selected: row.id, view: "repositories" });
    if (copy) setCopyID(copy.id);
  }, [loading, rows, ui]);
  const status = useQuery({
    queryKey: ["git", "status", checkout?.id],
    queryFn: () => api("GitStatus", checkout!.id),
    enabled: !!checkout && !checkout.plainDirectory,
    refetchInterval: checkout ? 12000 : false,
  });
  const health = useQuery({
    queryKey: ["git", "health", checkout?.id],
    queryFn: () => api("CheckoutHealth", checkout!.id),
    enabled: !!checkout && !checkout.plainDirectory && status.isError,
    retry: false,
  });
  const damagedCheckout =
    status.isError &&
    health.data &&
    (health.data.state === "corrupted" || health.data.state === "missing")
      ? health.data
      : undefined;
  const branches = useQuery({
    queryKey: ["git", "branches", checkout?.id],
    queryFn: () => api("GitBranches", checkout!.id),
    enabled:
      !!checkout &&
      !checkout.plainDirectory &&
      (popup === "branches" || popup === "branch"),
  });
  const environment = useQuery({
    queryKey: ["git", "environment", st.settings.gitPath],
    queryFn: () => api("GitVersion"),
    enabled: isDesktop,
    staleTime: 60000,
  });
  const remotes = status.data?.remotes || checkout?.remotes || [];
  const requestedRemote = remoteChoices[checkout?.id || ""] ?? "origin";
  const remote = remotes.some((r) => r.name === requestedRemote)
    ? requestedRemote
    : "";
  const tracking = status.data?.tracking?.find((t) => t.remote === remote);
  const selectedRemote = remotes.find((r) => r.name === remote);
  const githubPath = githubRepositoryPath(selectedRemote?.url || "");
  const upstreamRemote = status.data?.upstream?.split("/")[0] || "";
  const matchingUpstream = !!remote && upstreamRemote === remote;
  // Git keeps the old tracking refs when a remote changes destination.
  const [pendingFetch, setPendingFetch] = useState<Record<string, string>>({});
  const remoteKey = JSON.stringify([checkout?.id, remote]);
  const needsFetch = remoteKey in pendingFetch && !st.tasks.some(
    t => t.id === pendingFetch[remoteKey] && t.state === "succeeded",
  );
  const ahead = needsFetch ? 0 : tracking?.ahead ?? (matchingUpstream ? status.data?.ahead ?? 0 : 0);
  const behind = needsFetch ? 0 : tracking?.behind ?? (matchingUpstream ? status.data?.behind ?? 0 : 0);
  const lastFetch =
    st.tasks.find(
      (t) =>
        t.kind === "fetch" &&
        t.target === checkout?.id &&
        t.state === "succeeded",
    )?.finishedAt ||
    "";
  const statusUpdated = status.dataUpdatedAt
    ? new Date(status.dataUpdatedAt).toISOString()
    : "";
  const {
    account,
    profile,
    source: accessSource,
  } = resolveAccessAccount(st, checkout, remote);
  const tasks = [...ui.localTasks, ...st.tasks].sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
  const activeTasks = tasks.filter((t) =>
    ["queued", "running"].includes(t.state),
  );
  const checkoutTasks = checkout
    ? activeTasks.filter((t) => t.target === checkout.id)
    : [];
  const busy = pendingOperations > 0 || checkoutTasks.length > 0;
  const refreshingStatus =
    !!checkout && !checkout.plainDirectory && status.isFetching;
  const verifying = status.isPending || status.isFetching || status.isError;
  const currentRequest =
    networkRequest?.checkoutId === checkout?.id ? networkRequest : undefined;
  const networkDisabled =
    !checkout ||
    !!checkout.plainDirectory ||
    !remote ||
    !account ||
    account.status === "auth_required" ||
    busy ||
    !!networkRequest ||
    verifying;
  const lastNetworkTask = st.tasks.find(
    (t) =>
      t.target === checkout?.id &&
      t.state === "succeeded" &&
      ["fetch", "pull", "push"].includes(t.kind),
  );
  const remoteCheckQuery = {
    queryKey: [
      "remote-update", checkout?.id, remote, selectedRemote?.url, status.data?.branch, tracking?.branch,
      account?.id, account?.status, lastNetworkTask?.id,
    ],
    queryFn: async (): Promise<RemoteCheck | null> =>
      (await api("CheckRemoteUpdate", checkout!.id, remote)) ?? null,
    staleTime: 10000,
    retry: false,
  };
  const remoteCheck = useQuery({ ...remoteCheckQuery, enabled: false });
  const remoteHasUpdates =
    !!remoteCheck.data?.updated && remoteCheck.data.remote === remote;
  const relatedTasks = activeTasks.filter(
    (t) =>
      (t.kind === "sync" &&
        (t.target === account?.id || selected?.accountIDs.includes(t.target))) ||
      (t.kind === "clone" && t.target === selected?.repository?.id),
  );
  const visibleTasks = checkoutTasks.length ? checkoutTasks : relatedTasks;
  const currentTask =
    visibleTasks.find((t) => t.state === "running") ?? visibleTasks[0];
  let networkActivity = "";
  if (currentRequest && !checkoutTasks.length) {
    networkActivity = `正在启动 ${taskNames[currentRequest.operation]}…`;
  } else if (currentTask) {
    networkActivity = `${currentTask.state === "queued" ? "排队中" : "进行中"} · ${taskNames[currentTask.kind] || currentTask.kind}`;
  } else if (refreshingStatus) {
    networkActivity = "正在读取仓库状态…";
  }
  checkRemoteUpdateRef.current = () => {
    if (
      !isDesktop ||
      !checkout ||
      checkout.plainDirectory ||
      !remote ||
      busy ||
      !status.data ||
      status.data.detached ||
      verifying
    )
      return;
    if (account?.status === "auth_required") return;
    void client.fetchQuery(remoteCheckQuery).catch(() => {});
  };
  useEffect(() => {
    let off = () => {};
    let live = true;
    void onAppActivated(() => {
      checkRemoteUpdateRef.current();
      void client.invalidateQueries({ queryKey: ["git", "status"] });
      void client.invalidateQueries({ queryKey: ["state"] });
    }).then((dispose) => {
      if (live) off = dispose;
      else dispose();
    });
    return () => {
      live = false;
      off();
    };
  }, [client]);
  useEffect(() => {
    if (!loading) checkRemoteUpdateRef.current();
  }, [
    loading, checkout?.id, remote, selectedRemote?.url, busy, lastNetworkTask?.id, verifying,
    status.data?.branch, tracking?.branch, account?.id, account?.status,
  ]);
  const toastTask = tasks.find((t) => t.id === ui.toastTaskId);
  const unreadTasks = tasks.filter((t) => ui.unreadTaskIds.includes(t.id));
  const unreadCount = unreadTasks.length;
  const unreadFailed = unreadTasks.some((t) => t.state === "failed");
  const tasksLabel = [
    "任务中心",
    unreadCount ? `${unreadCount} 条未读` : "",
    activeTasks.length ? `${activeTasks.length} 项进行中` : "",
    unreadFailed ? "有任务失败" : "",
  ]
    .filter(Boolean)
    .join("，");
  const execute: Execute = async (fn) => {
    setError("");
    setPendingOperations((count) => count + 1);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      try {
        await client.invalidateQueries({ queryKey: ["state"] }, { cancelRefetch: false });
      } finally {
        setPendingOperations((count) => count - 1);
      }
    }
  };
  const activeGitPath = useRef(st.settings.gitPath);
  useEffect(() => {
    if (loading) return;
    if (activeGitPath.current !== st.settings.gitPath) {
      activeGitPath.current = st.settings.gitPath;
      void client.invalidateQueries({ queryKey: ["git"] });
    }
  }, [client, loading, st.settings.gitPath]);
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const apply = () => { document.documentElement.dataset.theme = theme === "system" ? (media?.matches ? "dark" : "light") : theme; };
    apply();
    media?.addEventListener("change", apply);
    localStorage.setItem("repo-berth-theme", theme);
    if (nativeMenubar)
      void import("@wailsio/runtime").then(({ Events }) =>
        Events.Emit("menu:theme", theme),
      );
    return () => media?.removeEventListener("change", apply);
  }, [theme, nativeMenubar]);
  useEffect(() => {
    localStorage.setItem("repo-berth-wrap", String(wordWrap));
  }, [wordWrap]);
  const refreshFinishedTask = useTaskUpdates(st.tasks, loading);
  useEffect(() => {
    let off = () => {};
    let live = true;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshing = false;
    let queued = false;
    const scheduleRefresh = () => {
      if (!live || refreshing || refreshTimer !== undefined) return;
      refreshTimer = setTimeout(async () => {
        refreshTimer = undefined;
        queued = false;
        refreshing = true;
        try {
          await client.invalidateQueries({ queryKey: ["state"] }, { cancelRefetch: false });
        } finally {
          refreshing = false;
          if (queued) scheduleRefresh();
        }
      }, 80);
    };
    void onStateChanged(() => {
      queued = true;
      scheduleRefresh();
    }, refreshFinishedTask).then((f) => {
      if (live) off = f;
      else f();
    });
    return () => {
      live = false;
      clearTimeout(refreshTimer);
      off();
    };
  }, [client, refreshFinishedTask]);
  useEffect(() => {
    if (!nativeMenubar) return;
    let off = () => {};
    let live = true;
    void import("@wailsio/runtime").then(({ Events }) => {
      const unsubscribe = Events.On("menu:action", (event) => {
        const command = typeof event.data === "string" ? event.data : "";
        nativeCommands.current[command]?.();
      });
      if (live) off = unsubscribe;
      else unsubscribe();
    });
    return () => {
      live = false;
      off();
    };
  }, [nativeMenubar]);
  useEffect(() => {
    useUI.getState().settleCommitDrafts(st.tasks);
  }, [st.tasks, ui.commitSubmissions]);
  useEffect(() => {
    if (!error) return;
    const now = new Date().toISOString();
    useUI.getState().notifyTask({
      id: crypto.randomUUID(), kind: "notice", target: checkout?.id || "",
      state: "failed", progress: "", errorCode: "", error,
      startedAt: now, finishedAt: now,
    }, true);
    setError("");
  }, [error, checkout?.id]);
  useEffect(() => {
    if (ui.tasksOpen) ui.dismissToast();
  }, [ui.tasksOpen, ui.dismissToast]);
  useEffect(() => {
    if (ui.view === "accounts") setPanel("accounts");
    if (ui.view === "settings") setPanel("settings");
  }, [ui.view]);
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!(event.target as Element).closest("[data-desktop-popup]"))
        setPopup("");
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPopup("");
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPopup("repositories");
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", key);
    };
  }, []);
  const show = (next: Panel) => {
    setPopup("");
    setPanel(next);
  };
  const closePanel = () => {
    setPanel("");
    ui.set({ view: "repositories" });
  };
  const choose = (row: Row, id?: string, chosenRemote?: string) => {
    const nextCheckout = id || row.checkouts[0]?.id || "";
    if (nextCheckout !== (checkout?.id || "") && !canLeaveWorktree.current()) return false;
    setCloudID("");
    setCopyID(nextCheckout);
    if (chosenRemote && id)
      setRemoteChoices((v) => ({ ...v, [id]: chosenRemote }));
    ui.set({ selected: row.id, view: "repositories" });
    setPopup("");
    setTab("changes");
    void api("MarkVisited", row.id).catch((e) => setError(errorMessage(e)));
    if (id && id !== row.id)
      void api("MarkVisited", id).catch((e) => setError(errorMessage(e)));
    return true;
  };
  const openTarget = (target: string) => {
    const row = rows.find((r) => r.checkouts.some((c) => c.id === target));
    if (row && choose(row, target)) {
      ui.set({ scope: "all", query: "" });
      setRepositorySearch("");
      ui.set({ tasksOpen: false });
    }
  };
  const chooseAccount = (id: string) => {
    setPopup("");
    void execute(() =>
      api(
        "SetAccessAccount",
        checkout && !checkout.plainDirectory ? checkout.id : "",
        remote,
        id,
      ),
    );
  };
  const clone = (row: Row, request?: Task["cloneRequest"]) => {
    setCloneID(row.id);
    setCloneRequest(request);
    show("clone");
  };
  const network = async (operation: string) => {
    if (!checkout || networkDisabled) return;
    setNetworkRequest({ checkoutId: checkout.id, operation });
    try {
      await execute(async () => {
        const task = await api("GitNetwork", checkout.id, remote, operation);
        if (needsFetch && operation === "fetch") {
          setPendingFetch(v => ({ ...v, [remoteKey]: task }));
        }
      });
    } finally {
      setNetworkRequest(undefined);
    }
  };
  const remoteSelect = checkout && (
    <select
      aria-label="选择 remote"
      value={remote}
      onChange={(e) =>
        setRemoteChoices((v) => ({ ...v, [checkout.id]: e.target.value }))
      }
    >
      <option value="" disabled>
        {remotes.length ? "请选择远端" : "未配置远端"}
      </option>
      {remotes.map((r) => (
        <option key={r.name}>{r.name}</option>
      ))}
    </select>
  );
  const action =
    behind && !ahead ? "pull" : ahead && !behind ? "push" : "fetch";
  const canSetupRemote = !!checkout && !checkout.plainDirectory && !remote && !busy && !verifying;
  const networkTitle = !checkout
    ? "远端操作"
    : checkout.plainDirectory
      ? "普通目录"
      : remote
        ? taskNames[action] + " " + remote
        : remotes.length ? "请选择远端" : "关联远程仓库";
  let networkStatus = networkActivity;
  if (!networkStatus) {
    if (status.isError && checkout && !checkout.plainDirectory) networkStatus = "状态读取失败";
    else if (!checkout) networkStatus = "请先选择本地仓库";
    else if (checkout.plainDirectory) networkStatus = "仅本地文件";
    else if (status.data?.detached) networkStatus = "已分离 HEAD";
    else if (!remote) networkStatus = remotes.length ? "在远端菜单中选择" : "选择仓库或粘贴地址";
    else if (account?.status === "auth_required") networkStatus = "需要重新授权";
    else if (!account) networkStatus = "请选择访问账号";
    else if (needsFetch) networkStatus = "地址已变更，请先 Fetch";
    else if (remoteHasUpdates) networkStatus = "远端有新提交";
    else if (remoteCheck.isError) networkStatus = "远端更新检查失败";
    else if (statusUpdated || lastFetch) {
      networkStatus = (statusUpdated ? "状态更新 " : "上次获取 ") + formatSyncTime(statusUpdated || lastFetch);
    } else networkStatus = "等待状态同步";
  }
  const menuItems: Record<string, MenuNode[]> = {
    file: [
      {
        label: "添加本地仓库…",
        nativeAction: "file.import",
        action: () => show("import"),
      },
      {
        label: "管理本地目录…",
        nativeAction: "file.manage-local",
        action: () => show("local-management"),
      },
      {
        label: "克隆仓库…",
        nativeAction: "file.clone",
        action: () => {
          setCloneRequest(undefined);
          show("clone-url");
        },
      },
      {
        label: "设置…",
        nativeAction: "app.settings",
        action: () => show("settings"),
      },
    ],
    edit: [
      {
        label: "在编辑器中打开",
        nativeAction: "edit.open-editor",
        disabled: !checkout,
        action: () => {
          if (checkout)
            void execute(() => api("OpenCheckout", checkout.id, "editor"));
        },
      },
      {
        label: "复制本地路径",
        nativeAction: "edit.copy-path",
        disabled: !checkout,
        action: () => {
          if (checkout)
            void execute(() => navigator.clipboard.writeText(checkout.path));
        },
      },
    ],
    view: [
      {
        label: "变更",
        nativeAction: "view.changes",
        action: () => {
          setTab("changes");
          setPopup("");
        },
      },
      {
        label: "历史",
        nativeAction: "view.history",
        action: () => {
          setTab("history");
          setPopup("");
        },
      },
      {
        label: "刷新仓库状态",
        nativeAction: "view.refresh",
        disabled: !checkout,
        action: () => {
          if (!checkout) return;
          void status.refetch();
          setPopup("");
        },
      },
      {
        label: "自动换行",
        nativeAction: "view.wrap",
        checked: wordWrap,
        action: () => {
          setWordWrap((value) => !value);
          setPopup("");
        },
      },
      {
        label: "任务中心",
        nativeAction: "view.tasks",
        action: () => {
          ui.set({ tasksOpen: true });
          setPopup("");
        },
      },
      {
        label: "主题",
        children: [
          {
            label: "跟随系统",
            nativeAction: "view.theme.system",
            checked: theme === "system",
            action: () => setTheme("system"),
          },
          {
            label: "日间",
            nativeAction: "view.theme.light",
            checked: theme === "light",
            action: () => setTheme("light"),
          },
          {
            label: "暗黑",
            nativeAction: "view.theme.dark",
            checked: theme === "dark",
            action: () => setTheme("dark"),
          },
        ],
      },
    ],
    repository: [
      {
        label: "使用 VS Code 打开项目",
        nativeAction: "repository.open-vscode",
        disabled: !checkout,
        action: () => {
          if (checkout)
            void execute(() => api("OpenCheckout", checkout.id, "vscode"));
        },
      },
      {
        label: "在文件管理器中打开",
        nativeAction: "repository.open-folder",
        disabled: !checkout,
        action: () => {
          if (checkout)
            void execute(() => api("OpenCheckout", checkout.id, "folder"));
        },
      },
      {
        label: "用命令行打开",
        nativeAction: "repository.open-terminal",
        disabled: !checkout,
        action: () => {
          if (checkout)
            void execute(() => api("OpenCheckout", checkout.id, "terminal"));
        },
      },
      {
        label: "在 GitHub 中查看",
        nativeAction: "repository.open-github",
        disabled: !(checkout && githubPath) && !selected?.repository,
        action: () => {
          if (checkout && githubPath)
            void execute(() =>
              api("OpenCheckoutGitHub", checkout.id, remote),
            );
          else if (selected?.repository)
            void execute(() => api("OpenRepository", selected.id));
        },
      },
      {
        label: "分享到 GitHub…",
        nativeAction: "repository.share",
        hidden: remotes.some((r) => /github\.com/i.test(r.url)),
        disabled:
          !checkout || !!checkout.plainDirectory || !st.accounts.length,
        action: () => {
          if (checkout && !checkout.plainDirectory && st.accounts.length)
            show("share");
        },
      },
      {
        label: "仓库设置…",
        nativeAction: "repository.settings",
        disabled: !checkout,
        action: () => {
          if (checkout) show("repository");
        },
      },
      {
        label: selected?.favorite ? "取消收藏" : "收藏仓库",
        nativeAction: "repository.favorite",
        disabled: !selected,
        action: () => {
          if (selected)
            void execute(() => api("ToggleFavorite", selected.id));
        },
      },
    ],
    update: [
      {
        label: "检查更新…",
        nativeAction: "update.check",
        action: () => void execute(() => api("CheckForUpdates")),
      },
    ],
    help: [
      {
        label: "账号与身份…",
        nativeAction: "help.accounts",
        action: () => show("accounts"),
      },
      {
        label: "关于 Repo Berth",
        nativeAction: "help.about",
        action: () => show("about"),
      },
    ],
  };
  const menuIcons: Record<string, ReactNode> = {
    "file.import": <FolderPlus size={14} />,
    "file.manage-local": <FolderGit2 size={14} />,
    "file.clone": <Download size={14} />,
    "app.settings": <Settings2 size={14} />,
    "edit.open-editor": <Code2 size={14} />,
    "edit.copy-path": <Copy size={14} />,
    "view.changes": <FileText size={14} />,
    "view.history": <Clock3 size={14} />,
    "view.refresh": <RefreshCw size={14} />,
    "view.wrap": <WrapText size={14} />,
    "view.tasks": <Activity size={14} />,
    "view.theme.system": <Monitor size={14} />,
    "view.theme.light": <Sun size={14} />,
    "view.theme.dark": <Moon size={14} />,
    "repository.open-vscode": <Code2 size={14} />,
    "repository.open-folder": <FolderOpen size={14} />,
    "repository.open-terminal": <Terminal size={14} />,
    "repository.open-github": <Github size={14} />,
    "repository.share": <Share2 size={14} />,
    "repository.settings": <Settings2 size={14} />,
    "repository.favorite": <Star size={14} />,
    "branch.switch": <GitBranch size={14} />,
    "update.check": <RefreshCw size={14} />,
    "help.accounts": <UsersRound size={14} />,
    "help.about": <Info size={14} />,
  };
  const menuIcon = (nativeAction?: string) =>
    nativeAction ? menuIcons[nativeAction] : undefined;
  const commands: Record<string, () => void> = {
    "branch.switch": () => setPopup("branch"),
  };
  for (const items of Object.values(menuItems))
    for (const item of items) {
      if (item.nativeAction && item.action)
        commands[item.nativeAction] = item.action;
      for (const child of item.children ?? [])
        if (child.nativeAction) commands[child.nativeAction] = child.action;
    }
  nativeCommands.current = commands;
  const scope = ui.scope.startsWith("account:") && !st.accounts.some(a => a.id === ui.scope.slice(8)) ? "all" : ui.scope;
  const filtered = filterRows(rows, scope, repositorySearch, "", "all", st);
  const popupButton = (
    name: Popup,
    label: ReactNode,
    extra = "",
    disabled = false,
    accessibleName?: string,
  ) => (
    <button
      disabled={disabled}
      className={extra}
      aria-label={accessibleName}
      aria-expanded={popup === name}
      onClick={() => setPopup((p) => (p === name ? "" : name))}
    >
      {label}
    </button>
  );
  const [mergeSource, previewMerge] = useState("");
  const [modules, showModules] = useState(false);
  const [parents, setParents] = useState<Record<string, string>>({});
  const [desk, openDesk] = useState(false);
  const [fetchForMerge, setFetchForMerge] = useState<{
    task: string;
    id: string;
    source: string;
  }>();
  const conflicts = hasConflicts(status.data);
  useEffect(() => {
    openDesk(false);
    previewMerge("");
    showModules(false);
  }, [checkout?.id]);
  useEffect(() => {
    if (conflicts) openDesk(true);
  }, [checkout?.id, conflicts]);
  useEffect(() => {
    if (!fetchForMerge) return;
    const t = st.tasks.find((t) => t.id === fetchForMerge.task);
    if (!t || ["queued", "running"].includes(t.state)) return;
    setFetchForMerge(undefined);
    if (
      t.state === "succeeded" &&
      checkout?.id === fetchForMerge.id &&
      fetchForMerge.source ===
        "refs/remotes/" + remote + "/" + status.data?.branch
    )
      previewMerge(fetchForMerge.source);
  }, [fetchForMerge, st.tasks, checkout?.id, remote, status.data?.branch]);
  const mergeBranch = (b: { name: string; remote: string }) => {
    setPopup("");
    previewMerge((b.remote ? "refs/remotes/" : "refs/heads/") + b.name);
  };
  const branchList = branches.data || [];
  const localBranches = branchList.filter((branch) => !branch.remote);
  const remoteBranches = branchList.filter((branch) => branch.remote);
  const currentBranch = branchList.find((branch) => branch.current);
  const switchBranch = (name: string) => {
    void execute(async () => {
      await api("SwitchBranch", checkout!.id, name, false);
      setPopup("");
    });
  };
  const branchPopup = (
    <div className="desktop-popover branch-popover">
      <header>
        切换分支{" "}
        <button aria-label="关闭分支菜单" onClick={() => setPopup("")}>
          <X size={15} />
        </button>
      </header>
      <input
        autoFocus
        aria-label="筛选分支"
        placeholder="筛选分支…"
        value={branchSearch}
        onChange={(e) => setBranchSearch(e.target.value)}
      />
      {branches.isPending ? (
        <Loading />
      ) : branches.isError ? (
        <ErrorNotice message={errorMessage(branches.error)} />
      ) : (
        <div className="branch-choices">
          <div className="branch-heading">HEAD（当前分支）</div>
          <div className="branch-current">
            <GitBranch size={14} />
            <strong>
              {currentBranch?.name || status.data?.branch || "HEAD"}
            </strong>
            <Check size={14} />
          </div>
          <div className="branch-heading">本地</div>
          <BranchTreeView
            branches={localBranches}
            prefix="local"
            search={branchSearch}
            collapsed={collapsedBranchFolders}
            setCollapsed={setCollapsedBranchFolders}
            onSwitch={switchBranch}
            onMerge={mergeBranch}
            busy={busy}
          />
          {remoteBranches.length > 0 && (
            <>
              <div className="branch-heading">远程</div>
              <BranchTreeView
                branches={remoteBranches}
                prefix="remote"
                search={branchSearch}
                collapsed={collapsedBranchFolders}
                setCollapsed={setCollapsedBranchFolders}
                onSwitch={switchBranch}
                onMerge={mergeBranch}
                busy={busy}
              />
            </>
          )}
          {!branchList.some((branch) =>
            branch.name.toLowerCase().includes(branchSearch.toLowerCase()),
          ) && <p className="desktop-list-empty">没有匹配的分支</p>}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void execute(async () => {
            await api("SwitchBranch", checkout!.id, newBranch.trim(), true);
            setNewBranch("");
            setPopup("");
          });
        }}
      >
        <input
          aria-label="新分支名称"
          placeholder="新分支名称"
          value={newBranch}
          onChange={(e) => setNewBranch(e.target.value)}
        />
        <button disabled={busy || !newBranch.trim() || !checkout}>
          <Plus size={14} />
          新建分支
        </button>
      </form>
    </div>
  );
  return (
    <div className={`desktop-shell${customTitlebar ? " custom-titlebar" : ""}${nativeMenubar ? " native-menubar" : ""}`}>
      <nav className="desktop-menubar" aria-label="应用菜单">
        <img src="/app-icon.png" alt="" width="17" height="17" />
        <span className="desktop-app-name">Repo Berth</span>
        {[
          ["file", "文件"],
          ["edit", "编辑"],
          ["view", "视图"],
          ["repository", "仓库"],
          ["branch", "分支"],
          ["update", "更新"],
          ["help", "帮助"],
        ].map(([id, label]) => (
          <div data-desktop-popup key={id} onMouseEnter={() => {
            if (["file", "edit", "view", "repository", "branch", "update", "help"].includes(popup)) setPopup(id as Popup);
          }}>
            {popupButton(id as Popup, label)}
            {popup === id &&
              (id === "branch" ? (
                branchPopup
              ) : (
                <div className="desktop-popover menu-popover">
                  {menuItems[id]
                    ?.filter((item) => !item.hidden)
                    .map((item) =>
                    item.children ? (
                      <div className="menu-submenu" key={item.label}>
                        <button
                          className="menu-submenu-trigger"
                          disabled={item.disabled}
                        >
                          <span className="menu-item-label">
                            {menuIcon(item.nativeAction)}
                            {item.label}
                          </span>
                          <ChevronRight size={14} />
                        </button>
                        <div className="menu-submenu-panel">
                          {item.children.map((child) => (
                            <button
                              key={child.label}
                              className={child.checked ? "checked" : ""}
                              onClick={() => {
                                setPopup("");
                                child.action();
                              }}
                            >
                              <span className="menu-item-label">
                                {menuIcon(child.nativeAction)}
                                {child.label}
                              </span>
                              {child.checked && <Check size={14} />}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <button
                        key={item.label}
                        className={item.checked ? "checked" : ""}
                        disabled={item.disabled}
                        onClick={() => {
                          setPopup("");
                          item.action?.();
                        }}
                      >
                        <span className="menu-item-label">
                          {menuIcon(item.nativeAction)}
                          {item.label}
                        </span>
                        {item.checked && <Check size={14} />}
                      </button>
                    ),
                  )}
                </div>
              ))}
          </div>
        ))}
        {customTitlebar && (
          <>
            <span className="desktop-title-drag" aria-hidden="true" />
            <div className="desktop-window-controls">
              <button type="button" aria-label="最小化" title="最小化" onClick={() => windowCommand("Minimise")}><Minus size={16} /></button>
              <button type="button" aria-label="最大化或还原" title="最大化或还原" onClick={() => windowCommand("ToggleMaximise")}><Square size={13} /></button>
              <button type="button" aria-label="关闭窗口" title="关闭" onClick={() => windowCommand("Close")}><X size={17} /></button>
            </div>
          </>
        )}
      </nav>
      <header className="desktop-toolbar">
        <div className="toolbar-unit repository-unit" data-desktop-popup>
          {popupButton(
            "repositories",
            <>
              {selected ? (
                <RepositoryMark name={selected.name} size={28} />
              ) : (
                <FolderGit2 size={20} />
              )}
              <span>
                <small>当前仓库</small>
                <h1>{cloud?.name || selected?.name || "选择仓库"}</h1>
              </span>
              <ChevronDown size={14} />
            </>,
          )}
        </div>
        <div className="toolbar-unit branch-unit" data-desktop-popup>
          {popupButton(
            "branches",
            <>
              <GitBranch size={20} />
              <span>
                <small>当前分支</small>
                <strong>
                  {status.data?.detached
                    ? "分离 HEAD"
                    : checkout?.plainDirectory
                      ? "非 Git 仓库"
                      : status.data?.branch || (checkout ? "读取中…" : "—")}
                </strong>
              </span>
              <ChevronDown size={14} />
            </>,
            "",
            !checkout || !!checkout.plainDirectory,
          )}
          {popup === "branches" && branchPopup}
        </div>
        <div className="toolbar-unit network-unit" data-desktop-popup>
          <button
            disabled={networkDisabled && !canSetupRemote}
            onClick={() => {
              if (remote) network(action);
              else if (remotes.length) setPopup("network");
              else show("repository");
            }}
          >
            {networkActivity ? (
              <RefreshCw size={20} className="network-spinner" aria-hidden="true" />
            ) : canSetupRemote ? (
              <Plus size={20} />
            ) : action === "pull" ? (
              <ArrowDown size={20} />
            ) : action === "push" ? (
              <ArrowUp size={20} />
            ) : (
              <RefreshCw size={20} />
            )}
            <span>
              <span className="network-title">
                <strong>{networkTitle}</strong>
                {(ahead > 0 || behind > 0) && (
                  <span className="sync-pill">
                    {ahead > 0 && <span className="sync-ahead">↑{ahead}</span>}
                    {behind > 0 && (
                      <span className="sync-behind">↓{behind}</span>
                    )}
                  </span>
                )}
                {remoteHasUpdates && !networkActivity && (
                  <span
                    className="remote-update-dot"
                    title="远端有新提交，可 Fetch 查看"
                  />
                )}
              </span>
              <small aria-live="polite">{networkStatus}</small>
            </span>
          </button>
          {popupButton(
            "network", <ChevronDown size={14} />, "network-more",
            !checkout || !!checkout.plainDirectory, "更多远端操作",
          )}
          {popup === "network" && (
            <div className="desktop-popover menu-popover">
              {(remotes.length > 1 || (!remote && remotes.length > 0)) && (
                <Field label="远端">{remoteSelect}</Field>
              )}
              <button onClick={() => show("repository")}>管理远端…</button>
              {account?.status === "auth_required" && (
                <button onClick={() => show("accounts")}>管理账号授权</button>
              )}
              {remote && !account && (
                <button onClick={() => show("binding")}>配置访问账号</button>
              )}
              {remote&&checkout&&status.data&&!status.data.detached&&<button disabled={networkDisabled||conflicts} onClick={()=>{setPopup("");void execute(async()=>{
                const task=await api("GitNetwork",checkout.id,remote,"fetch-merge");
                setFetchForMerge({task,id:checkout.id,source:"refs/remotes/"+remote+"/"+status.data!.branch})
              })}}>获取并合并远端同名分支…</button>}
              {remote && ["fetch", "pull", "push"].map((op) => (
                <button
                  key={op}
                  disabled={networkDisabled}
                  onClick={() => {
                    network(op);
                    setPopup("");
                  }}
                >
                  {op === "fetch"
                    ? "Fetch"
                    : op === "pull"
                      ? "Pull"
                      : "Push"}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="toolbar-spacer" />
        {checkout&&selected?.repository&&<button className="rb-tool" onClick={()=>browseCloud(selected)}>云端代码</button>}
        <div className="toolbar-unit account-unit" data-desktop-popup>
          {popupButton(
            "accounts",
            <>
              {account ? (
                <AccountAvatar account={account} size={28} />
              ) : (
                <UsersRound size={20} />
              )}
              <span>
                <small>访问账号 · {accessSource}</small>
                <strong>{account?.login || "选择或添加账号"}</strong>
              </span>
              <ChevronDown size={14} />
            </>,
          )}
          {popup === "accounts" && (
            <div className="desktop-popover account-popover">
              <header>
                GitHub 账号 <span>{st.accounts.length}</span>
              </header>
              {st.accounts.map((a) => (
                <button
                  className="account-choice"
                  disabled={busy}
                  key={a.id}
                  onClick={() => chooseAccount(a.id)}
                >
                  <AccountAvatar account={a} size={29} />
                  <span>
                    <strong>{a.login}</strong>
                    <small>
                      {a.status === "auth_required" ? "需要重新授权" : "GitHub"}
                      {a.id === st.settings.defaultAccountId ? " · 默认" : ""}
                    </small>
                  </span>
                  {a.id === account?.id && <Check size={16} />}
                </button>
              ))}
              <button onClick={() => show("accounts")}>
                <Plus size={15} />
                添加 / 管理账号
              </button>
              
            </div>
          )}
        </div>
      </header>
      {popup === "repositories" && (
        <div className="desktop-popover repository-popover" data-desktop-popup>
          <header>
            仓库{" "}
            <button aria-label="关闭仓库菜单" onClick={() => setPopup("")}>
              <X size={15} />
            </button>
          </header>
          <div className="repository-picker-tools">
            <label>
              <Search size={15} />
              <input
                aria-label="搜索仓库"
                autoFocus
                value={repositorySearch}
                onChange={(e) => setRepositorySearch(e.target.value)}
                placeholder="搜索仓库或本地路径…"
              />
            </label>
            <ScopePicker
              state={st}
              value={scope}
              onChange={(scope) => ui.set({ scope })}
            />
          </div>
          <div className="repository-picker-list">
            {filtered.map((row) => (
              <div className="repository-picker-group" key={row.id}>
                {row.checkouts.length && scope!=="cloud" ? (
                  row.checkouts.map((c) => (
                    <button
                      key={c.id}
                      className={`repository-row ${checkout?.id === c.id ? "selected" : ""}`}
                      onClick={() => {
                        const requested = scope.startsWith("account:")
                          ? scope.slice(8)
                          : "";
                        const b = st.bindings.find(
                          (b) =>
                            b.checkoutId === c.id && b.accountId === requested,
                        );
                        choose(row, c.id, b?.remote);
                      }}
                    >
                      <RepositoryMark name={row.name} />
                      <span>
                        <strong>
                          {row.repository
                            ? `${row.owner}/${row.name}`
                            : row.name}
                          {c.plainDirectory ? " · 普通目录" : ""}
                        </strong>
                        <small>{displayRepositoryPath(c.path)}</small>
                      </span>
                      {row.favorite && <Star size={13} />}
                    </button>
                  ))
                ) : (
                  <button className="repository-row" onClick={() => browseCloud(row)}>
                    <RepositoryMark name={row.name} />
                    <span>
                      <strong>
                        {row.owner}/{row.name}
                      </strong>
                      <small>云端仓库 · 浏览代码</small>
                    </span>
                    <ChevronRight size={15} />
                  </button>
                )}
              </div>
            ))}
            {!filtered.length && (
              <p className="desktop-list-empty">
                {rows.length
                  ? "没有匹配的仓库"
                  : "还没有仓库，添加本地目录或克隆 GitHub 仓库。"}
              </p>
            )}
          </div>
          <footer>
            <button onClick={() => show("import")}>
              <FolderOpen size={14} />
              添加本地仓库
            </button>
            <button
              disabled={!st.accounts.length}
              onClick={() =>
                void execute(async () => {
                  for (const a of st.accounts)
                    await api("SyncRepositories", a.id);
                })
              }
            >
              <RefreshCw size={14} />
              同步云端列表
            </button>
          </footer>
        </div>
      )}
      {toastTask && !ui.tasksOpen && <TaskToast
        task={toastTask} st={st} revision={ui.toastRevision}
        onDismiss={ui.dismissToast}
        onOpen={() => ui.set({ tasksOpen: true })}
      />}
      {isError ? (
        <div className="desktop-fatal">
          <ErrorNotice message="无法读取本地数据" />
          <button
            onClick={() =>
              void client.invalidateQueries({ queryKey: ["state"] })
            }
          >
            重新读取
          </button>
        </div>
      ) : loading ? (
        <div className="desktop-fatal">
          <Loading />
        </div>
      ) : cloud?.repository ? (
        <Cloud key={cloud.id} repo={cloud.repository} st={st} initial={cloudAccount} clone={a=>{setCloudAccount(a); clone(cloud)}} back={cloud.checkouts.length?()=>choose(cloud,cloud.checkouts.find(c=>c.id===copyID)?.id):undefined}/>
      ) : checkout?.plainDirectory ? (
        <main className="desktop-plain-directory">
          <FolderOpen size={36} />
          <h1>
            {checkout.name} <small>普通目录 · 非 Git 仓库</small>
          </h1>
          <p className="path-text">{displayRepositoryPath(checkout.path)}</p>
          <div className="form-actions">
            <button
              onClick={() =>
                void execute(() => api("OpenCheckout", checkout.id, "folder"))
              }
            >
              打开文件夹
            </button>
            <button
              onClick={() =>
                void execute(() => api("OpenCheckout", checkout.id, "editor"))
              }
            >
              打开编辑器
            </button>
            <button onClick={() => show("repository")}>目录设置</button>
            <button
              onClick={() =>
                void execute(() => api("ImportCheckout", checkout.path))
              }
            >
              重新检测 Git 仓库
            </button>
          </div>
        </main>
      ) : checkout && damagedCheckout ? (
        <main className="desktop-plain-directory desktop-damaged-checkout">
          <AlertTriangle size={36} />
          <h1>
            {damagedCheckout.state === "missing"
              ? "本地目录不可用"
              : "仓库元数据可能已损坏"}
            <small>无法读取此仓库的 Git 状态</small>
          </h1>
          <p>{damagedCheckout.message}</p>
          <p className="path-text">{displayRepositoryPath(checkout.path)}</p>
          <p className="desktop-damaged-note" role="alert">
            移出管理只会清理 Repo Berth
            中的目录记录、账号绑定和分组关联，不会删除磁盘上的目录、文件或 Git
            历史。修复后可以重新导入。
          </p>
          <div className="form-actions">
            <button className="danger" onClick={() => show("forget")}>
              <Trash2 size={14} />
              移出损坏的仓库…
            </button>
            <button
              onClick={() => {
                void status.refetch();
                void health.refetch();
              }}
            >
              <RefreshCw size={14} />
              重新检测
            </button>
            <button onClick={() => show("repository")}>仓库设置</button>
          </div>
        </main>
      ) : checkout ? (
        <Worktree
          key={checkout.id}
          checkout={checkout}
          state={st}
          row={selected!}
          status={status.data}
          statusError={status.isError ? errorMessage(status.error) : ""}
          verifying={verifying}
          remote={remote}
          accountID={account?.id || ""}
          busy={busy}
          tab={tab}
          setTab={setTab}
          wordWrap={wordWrap}
          setWordWrap={setWordWrap}
          execute={execute}
          configure={() => show("repository")}
          accountSettings={() => show("accounts")}
          showModules={()=>showModules(true)}
          showConflicts={()=>openDesk(true)}
          canLeaveRef={canLeaveWorktree}
          openRepository={() =>
            void execute(() => api("OpenRepository", selected!.id))
          }
        />
      ) : (
        <div className="desktop-workspace no-repository">
          <aside className="desktop-sidebar">
            <div className="desktop-tabs">
              <button className="active">变更</button>
              <button disabled>历史</button>
            </div>
            <p className="desktop-list-empty">请选择本地仓库</p>
            <div className="empty-commit">
              <input disabled placeholder="提交摘要（必填）" />
              <textarea disabled placeholder="描述" />
              <button disabled>提交</button>
            </div>
          </aside>
          <main className="desktop-detail">
            <div className="desktop-start">
              <FolderGit2 size={42} strokeWidth={1.2} />
              <h2>开始管理你的仓库</h2>
              <div className="desktop-next-actions">
                <ActionRow
                  title="添加已有的本地仓库"
                  action="选择本地目录"
                  onClick={() => show("import")}
                />
                <ActionRow
                  title="从 GitHub 克隆仓库"
                  action="填写仓库地址"
                  onClick={() => { setCloneRequest(undefined); show("clone-url"); }}
                />
                {!st.accounts.length && <ActionRow
                  title="连接 GitHub 账号"
                  action="添加 GitHub 账号"
                  onClick={() => show("accounts")}
                />}
              </div>
              {!isDesktop && (
                <p className="desktop-preview">
                  浏览器预览 · Git 操作请使用桌面应用
                </p>
              )}
            </div>
          </main>
        </div>
      )}
      {checkout&&modules&&<Submodules id={checkout.id} st={st} account={account?.id||""} close={()=>showModules(false)} enter={child=>{
        if(!canLeaveWorktree.current())return;
        setParents(p=>({...p,[child]:checkout.id}));
        setCopyID(child);setTab("changes");showModules(false);
      }}/>}
      {checkout&&mergeSource&&<MergePreview id={checkout.id} remote={remote} source={mergeSource} close={()=>previewMerge("")}/>}
      {checkout&&desk&&<MergeDesk id={checkout.id} remote={remote} close={()=>openDesk(false)}/>}
      <footer className="desktop-statusbar">
        {checkout&&parents[checkout.id]&&<button onClick={()=>openTarget(parents[checkout.id])}>返回父仓库</button>}
        {checkout&&!checkout.plainDirectory&&<button onClick={()=>showModules(true)}>子仓库{status.data?.submodules?.length?" ("+status.data.submodules.length+")":""}</button>}
        {checkout&&ahead>0&&behind>0&&!conflicts&&<button onClick={()=>setPopup("network")}>分支已分叉 · 合并远端分支</button>}
        <span className="desktop-env-status">
          {version}
          {!isDesktop
            ? " · 浏览器预览"
            : environment.isError
              ? " · Git 不可用"
              : environment.data
                ? " · Git 已就绪"
                : " · 正在检测 Git"}
        </span>
        <div id="desktop-filebar-slot" className="desktop-filebar-slot" />
        <button onClick={() => show("settings")}>
          <Settings2 size={13} />
          设置
        </button>
        <button
          className={`desktop-tasks-toggle${unreadCount ? " has-unread" : ""}`}
          aria-label={tasksLabel}
          aria-expanded={ui.tasksOpen}
          onClick={() => ui.set({ tasksOpen: !ui.tasksOpen })}
        >
          <Activity size={13} />
          任务中心
          {unreadCount > 0 && (
            <span
              className={`task-badge${unreadFailed ? " failed" : ""}`}
              aria-hidden="true"
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
          {activeTasks.length ? ` · ${activeTasks.length} 项进行中` : ""}
        </button>
      </footer>
      {ui.tasksOpen && (
        <aside className="task-drawer desktop-tasks" aria-label="任务中心">
          <header>
            <div className="desktop-tasks-title">
              <h2>任务进度</h2>
              <span className="desktop-tasks-count">
                共 {tasks.length} 项
                {unreadCount > 0 ? ` · ${unreadCount} 条未读` : ""}
              </span>
            </div>
            <div className="desktop-tasks-actions">
              {unreadCount > 0 && (
                <button
                  className="task-read-all"
                  onClick={() => ui.markAllTasksRead()}
                >
                  <Check size={13} />
                  全部已读
                </button>
              )}
              <button
                className="task-drawer-close"
                aria-label="关闭任务中心"
                onClick={() => ui.set({ tasksOpen: false })}
              >
                <X size={18} />
              </button>
            </div>
          </header>
          <div className="task-list">
            {tasks.length ? (
              tasks.map((t) => (
                <TaskRow
                  key={t.id}
                  task={t}
                  st={st}
                  execute={execute}
                  unread={ui.unreadTaskIds.includes(t.id)}
                  onClone={() => {
                    if (t.cloneRequest?.url) { setCloneRequest(t.cloneRequest); show("clone-url"); }
                    else {
                      const row = rows.find((r) => r.id === t.target);
                      if (row) clone(row, t.cloneRequest);
                    }
                  }}
                  onOpenCheckout={() => openTarget(t.target)}
                />
              ))
            ) : (
              <p className="desktop-list-empty">
                还没有任务。同步、克隆、推送等操作的进度会显示在这里。
              </p>
            )}
          </div>
        </aside>
      )}
      {panel === "accounts" && (
        <Modal title="账号与身份" onClose={closePanel}>
          <AccountsView st={st} execute={execute} />
        </Modal>
      )}
      {panel === "settings" && (
        <Modal title="设置" onClose={closePanel}>
          <SettingsView st={st} execute={execute} />
        </Modal>
      )}
      {panel === "about" && (
        <Modal title="关于 Repo Berth" onClose={closePanel}>
          <div className="desktop-about">
            <img src="/app-icon.png" width="64" height="64" alt="" />
            <h2>Repo Berth {version}</h2>
            <p>熟悉的 Git 工作流，独立的多账号身份。</p>
            <p>账号凭据保存在本设备的系统凭据库。</p>
            <div className="form-actions">
              <button onClick={() => show("notices")}>第三方许可</button>
            </div>
          </div>
        </Modal>
      )}
      {panel === "notices" && (
        <Modal title="第三方许可" onClose={closePanel}>
          <NoticesView />
        </Modal>
      )}
      {panel === "import" && (
        <ImportModal
          execute={execute}
          onClose={closePanel}
          onImported={(rowID, id) => {
            if ((id || rowID) !== checkout?.id && !canLeaveWorktree.current()) return;
            ui.set({ selected: rowID, view: "repositories" });
            setCloudID("");
            setCopyID(id || rowID);
            setTab("changes");
          }}
        />
      )}
      {panel === "clone" && st.repositories.find((r) => r.id === cloneID) && (
        <Modal title="克隆仓库" onClose={closePanel}>
          <CloneForm
            key={cloneID + (cloneRequest?.destination || "")}
            repository={st.repositories.find((r) => r.id === cloneID)!}
            st={st}
            execute={execute}
            initial={cloneRequest}
            preferredAccountID={
              cloud ? cloudAccount : scope.startsWith("account:") ? scope.slice(8) : account?.id
            }
            onDone={() => {
              closePanel();
            }}
          />
        </Modal>
      )}
      {panel === "clone-url" && (
        <Modal title="克隆 GitHub 仓库" onClose={closePanel}>
          <CloneURLForm
            key={cloneRequest?.destination || "new"}
            st={st} execute={execute} initial={cloneRequest}
            preferredAccountID={cloud ? cloudAccount : scope.startsWith("account:") ? scope.slice(8) : account?.id}
            onDone={closePanel}
          />
        </Modal>
      )}
      {panel === "binding" && checkout && remote && (
        <BindingModal
          key={checkout.id + remote + account?.id}
          checkout={checkout}
          remote={remote}
          remoteURL={remotes.find((r) => r.name === remote)?.url || ""}
          st={st}
          execute={execute}
          initialAccountID={account?.id}
          onClose={closePanel}
        />
      )}
      {panel === "repository" && checkout && (
        <Modal title="仓库设置" onClose={closePanel}>
          <div className="desktop-repo-options">
            <Field label="本地副本">
              <select
                value={checkout.id}
                disabled={pendingOperations > 0}
                onChange={(e) => { if (canLeaveWorktree.current()) setCopyID(e.target.value); }}
              >
                {selected?.checkouts.map((c) => (
                  <option value={c.id} key={c.id}>
                    {displayRepositoryPath(c.path)}
                  </option>
                ))}
              </select>
            </Field>
            {!checkout.plainDirectory && (
              <>
                <RemoteSettings
                  key={JSON.stringify([checkout.id, remote, remotes.length === 0])}
                  remotes={remotes}
                  selected={selectedRemote}
                  repositories={st.repositories}
                  selector={remoteSelect}
                  disabled={busy || verifying}
                  save={async (mode, name, expected, address) => {
                    setCopyID(checkout.id);
                    setPendingOperations(n => n + 1);
                    try {
                      await api("ChangeRemote", checkout.id, mode, name, expected, address);
                      if (mode === "edit") {
                        setPendingFetch(v => ({ ...v, [remoteKey]: "" }));
                      }
                      setRemoteChoices(v => ({ ...v, [checkout.id]: mode === "remove" ? "" : name }));
                    } finally {
                      try {
                        await Promise.all([
                          client.invalidateQueries({ queryKey: ["state"] }),
                          client.invalidateQueries({ queryKey: ["git", "status", checkout.id] }),
                          client.invalidateQueries({ queryKey: ["git", "branches", checkout.id] }),
                        ]);
                      } finally {
                        setPendingOperations(n => n - 1);
                      }
                    }
                  }}
                />
                <h3>提交信息</h3>
                <CheckoutIdentity
                  key={checkout.id}
                  checkout={checkout}
                  execute={execute}
                />
              </>
            )}
            {!checkout.plainDirectory && remote && (
              <>
                <p>
                  访问账号：{account?.login || "未绑定"}（{accessSource}）
                  <br />
                  提交身份：
                  {(() => {
                    const p = effectiveCommitIdentity(st, checkout, profile, !!account);
                    return p ? `${p.name} <${p.email}>` : "未确认";
                  })()}
                </p>
                {selected?.repository && account && !st.access.some((entry) =>
                  entry.repositoryId === selected.repository?.id && entry.accountId === account.id
                ) && <p className="muted" role="status">最近的同步列表中没有此仓库，仍可使用当前本地副本。</p>}
                <button
                  disabled={!remote || verifying}
                  onClick={() => show("binding")}
                >
                  配置访问账号
                </button>
              </>
            )}
            <div className="desktop-options-actions">
              <button
                onClick={() =>
                  void execute(() => api("ToggleFavorite", selected!.id))
                }
              >
                <Star size={14} />
                {selected?.favorite ? "取消收藏" : "收藏仓库"}
              </button>
              {!checkout.plainDirectory &&
                !remotes.some((r) => /github\.com/i.test(r.url)) && (
                  <button onClick={() => show("share")}>
                    <Github size={14} />
                    分享到 GitHub
                  </button>
                )}
              {selected?.repository && (
                <button onClick={() => clone(selected)}>
                  <Plus size={14} />
                  新建副本
                </button>
              )}
            </div>
            <hr />
            <button disabled={busy} onClick={() => show("forget")}>
              将此副本移出管理…
            </button>
          </div>
        </Modal>
      )}
      {panel === "local-management" && (
        <LocalManagement st={st} execute={execute} onClose={closePanel} canForget={(id) => id !== checkout?.id || canLeaveWorktree.current()} />
      )}
      {panel === "share" && checkout && (
        <Modal title="分享到 GitHub" onClose={closePanel}>
          <ShareForm
            key={checkout.id}
            checkout={checkout}
            st={st}
            execute={execute}
            onDone={() => {
              closePanel();
            }}
          />
        </Modal>
      )}
      {panel === "forget" && checkout && (
        <Modal title="将此本地副本移出管理？" onClose={closePanel}>
          <p>将移除应用记录和账号绑定。磁盘文件和 Git 历史会保留。</p>
          <p className="path-text">{displayRepositoryPath(checkout.path)}</p>
          <div className="form-actions">
            <button onClick={closePanel}>取消</button>
            <button
              disabled={busy}
              onClick={() => {
                if (!canLeaveWorktree.current()) return;
                void execute(async () => {
                  await api("ForgetCheckout", checkout.id);
                  setCopyID("");
                  ui.set({ selected: "" });
                  closePanel();
                });
              }}
            >
              移出管理
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function formatSyncTime(value: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return date.toLocaleString("zh-CN", {
    ...(sameDay ? {} : { month: "2-digit", day: "2-digit" }),
    hour: "2-digit",
    minute: "2-digit",
  });
}
