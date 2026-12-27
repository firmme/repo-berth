import { CommitForm } from "./commit-form";
import { useWorkingTree } from "./working-tree";
import { usePendingEdit } from "./close-guard";
import { useWorkingRevision } from "./working-revision";
import { DocumentEditor } from "./document-editor";
import { displayRepositoryPath } from "./repository-path";
import { useEffect, useLayoutEffect, useState, type RefObject, type ReactNode, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  FolderGit2,
  FolderOpen,
  Search,
  X,
  GitCommitHorizontal,
  Columns2,
  Clock3,
  FileText,
  ArrowLeft,
  Folder,
  Files,
  FilePlus2,
  Pencil,
  EyeOff,
  FolderPlus,
  Eye,
  Undo2,
  RotateCcw,
} from "lucide-react";
import { api, errorMessage } from "./api";
import { effectiveCommitIdentity } from "./local-management";
import type {
  Checkout,
  FileStatus,
  GitStatus,
  State,
  RecoveryRequest,
} from "./types";
import type { Execute, Row } from "./catalog";
import {
  ActionRow,
  ErrorNotice,
  Field,
  Loading,
  Modal,
} from "./components";
import { DiffViewer, SplitDiffView, diffStats } from "./diff-view";
import {
  BinaryDiffPane,
  CommitMediaPreview,
  FilePreviewPane,
  FileStatusBar,
} from "./file-preview";
import {
  fileStats,
  fileStatusKind,
  folderStatusKind,
  hasStaged,
  hasUnstaged,
  treeStats,
  type FileTreeNode,
} from "./file-tree";
import { commitPills } from "./commit-labels";
import { FileContextMenu } from "./file-context-menu";
import { GitRecoveryModal } from "./git-recovery";
import { refreshWorkingQueries } from "./git-refresh";
import { useCommitHistory } from "./commit-history";
import { detectLanguage, type LanguageId } from "./highlight";

export function Worktree({
  checkout: c,
  state: st,
  row,
  status,
  statusError,
  verifying,
  remote,
  accountID,
  busy,
  tab,
  setTab,
  wordWrap,
  setWordWrap,
  execute,
  configure,
  accountSettings,
  openRepository,
  canLeaveRef, onDirtyChange, showModules, showConflicts,
}: {
  checkout: Checkout;
  state: State;
  row: Row;
  status?: GitStatus;
  statusError: string;
  verifying: boolean;
  remote: string;
  accountID: string;
  busy: boolean;
  tab: "changes" | "files" | "history";
  setTab: (tab: "changes" | "files" | "history") => void;
  wordWrap: boolean;
  setWordWrap: (value: (current: boolean) => boolean) => void;
  execute: Execute;
  configure: () => void;
  accountSettings: () => void;
  openRepository: () => void;
  showModules?:()=>void;
  showConflicts?:()=>void;
  canLeaveRef: RefObject<() => boolean>;
  onDirtyChange: (value: boolean) => void;
}) {
  const client = useQueryClient();
  const fileView = tab === "files" ? "all" : "changes";
  const [recovery, setRecovery] = useState<RecoveryRequest>();
  const [filter, setFilter] = useState(""),
    [selected, setSelected] = useState<{ path: string; staged: boolean }>(),
    [commitHash, setCommitHash] = useState(""),
    [historyFile, setHistoryFile] = useState(""),
    [diffMode, setDiffMode] = useState<"unified" | "split">("unified"),
    [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set()),
    [stageOverrides, setStageOverrides] = useState<Record<string, boolean>>({}),
    [stagingPaths, setStagingPaths] = useState<Set<string>>(new Set()),
    [stageError, setStageError] = useState(""),
    [menu, setMenu] = useState<{
      x: number;
      y: number;
      node: FileTreeNode;
    }>(),
    [editing, setEditing] = useState(""),
    [editorText, setEditorText] = useState(""),
    [editorOriginal, setEditorOriginal] = useState(""),
    [editorVersion, setEditorVersion] = useState(""),
    [editorLoading, setEditorLoading] = useState(false),
    [editorSaving, setEditorSaving] = useState(false),
    [editorError, setEditorError] = useState(""),
    [newFileOpen, setNewFileOpen] = useState(false),
    [newFileName, setNewFileName] = useState(""),
    [newFileInitial, setNewFileInitial] = useState(""),
    [newFileError, setNewFileError] = useState(""),
    [newItemKind, setNewItemKind] = useState<"file" | "dir">("file"),
    [treeSelected, setTreeSelected] = useState(""),
    [clipboard, setClipboard] = useState<{ path: string; cut: boolean }>(),
    [previewPath, setPreviewPath] = useState(""),
    [renameTarget, setRenameTarget] = useState<FileTreeNode>(),
    [renameName, setRenameName] = useState(""),
    [renameError, setRenameError] = useState(""),
    [fileBarSlot, setFileBarSlot] = useState<HTMLElement | null>(null),
    [formatBusy, setFormatBusy] = useState(false),
    [languageOverrides, setLanguageOverrides] = useState<
      Record<string, LanguageId>
    >({});
  useEffect(() => {
    setFileBarSlot(document.getElementById("desktop-filebar-slot"));
  }, []);
  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => {
      if (!(event.target as Element).closest(".desktop-context-menu"))
        setMenu(undefined);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(undefined);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", key);
    };
  }, [menu]);
  const files = status?.files || [];
  const conflictCount = files.filter((f) =>
    ["UU", "AA", "DD", "AU", "UA", "DU", "UD"].includes(f.index + f.worktree),
  ).length;
  const merging = !!status?.operation || !!conflictCount;
  const modules = new Set(status?.submodules);
  const {
    tree, filtered, searchTerm, results, trackedCount, expandedFolders,
    setExpandedFolders, loadMore, isExpandingTree, includeIgnored,
    toggleIgnored, expandAllTree, collapseAllTree, toggleTreeFolder, createBase,
  } = useWorkingTree(c, files, filter, fileView, treeSelected);
  const staged = files.filter(hasStaged);
  const isChanged = (f: FileStatus) => hasStaged(f) || hasUnstaged(f);
  const fullyStaged = (f: FileStatus) =>
    stagingPaths.has(f.path) ? stageOverrides[f.path] : hasStaged(f) && !hasUnstaged(f);
  const stageFiles = async (targets: FileStatus[], next: boolean) => {
    if (!targets.length) return;
    setStageError("");
    setStageOverrides((old) => Object.fromEntries([...Object.entries(old), ...targets.map((f) => [f.path, next])]));
    setStagingPaths((old) => new Set([...old, ...targets.map((f) => f.path)]));
    try {
      if (targets.length === 1) await api("StageFile", c.id, targets[0].path, next);
      else await api("StageFiles", c.id, targets.map((f) => f.path), next);
      await client.invalidateQueries({ queryKey: ["git", "status", c.id] });
      await client.invalidateQueries({ queryKey: ["git", "diff", c.id] });
    } catch (e) {
      setStageError(errorMessage(e));
      await client.invalidateQueries({ queryKey: ["git", "status", c.id] });
    } finally {
      setStageOverrides((old) => { const nextValues = { ...old }; for (const f of targets) delete nextValues[f.path]; return nextValues; });
      setStagingPaths((old) => { const nextValues = new Set(old); for (const f of targets) nextValues.delete(f.path); return nextValues; });
    }
  };
  const changedUnder = (node: FileTreeNode) => (node.file ? [node.file] :
    files.filter((f) => !node.path || f.path.startsWith(node.path + "/"))).filter(isChanged);
  const hasUnsavedEditor = !!editing && editorText !== editorOriginal;
  useLayoutEffect(() => {
    onDirtyChange(hasUnsavedEditor);
    return () => onDirtyChange(false);
  }, [hasUnsavedEditor, onDirtyChange]);
  const confirmDiscard = () =>
    !editorSaving && !formatBusy && (!hasUnsavedEditor || window.confirm("丢弃未保存的编辑？"));
  useLayoutEffect(() => {
    canLeaveRef.current = confirmDiscard;
    return () => { canLeaveRef.current = () => true; };
  }, [canLeaveRef, hasUnsavedEditor, editorSaving, formatBusy]);
  const selectFile = (f: FileStatus) => {
    if (f.index === "?") return openPreview(f.path);
    if (!confirmDiscard()) return;
    setEditing("");
    setPreviewPath("");
    setTreeSelected(f.path);
    setSelected({
      path: f.path,
      staged: hasStaged(f) && !hasUnstaged(f),
    });
  };
  const closeEditor = () => {
    if (!confirmDiscard()) return;
    setEditing("");
    setEditorError("");
  };
  const openPreview = (path: string) => {
    if (!confirmDiscard()) return;
    setEditing("");
    setSelected(undefined);
    setPreviewPath(path);
    setTreeSelected(path);
  };
  const activateFile = (item: FileStatus) => {
    setTreeSelected(item.path);
    if (isChanged(item)) {
      selectFile(item);
      return;
    }
    openPreview(item.path);
  };
  const openEditor = async (path: string) => {
    setMenu(undefined);
    if ((editing === path && !editorError) || editorLoading) return;
    if (!confirmDiscard()) return;
    setEditorError("");
    setEditorLoading(true);
    try {
      const document = await api("ReadWorkingDocument", c.id, path);
      setEditorText(document.content);
      setEditorOriginal(document.content);
      setEditorVersion(document.version);
      setEditing(path);
      setPreviewPath("");
      setTreeSelected(path);
      const target = files.find((item) => item.path === path);
      if (target && target.index !== "?")
        setSelected({
          path,
          staged: hasStaged(target) && !hasUnstaged(target),
        });
      else setSelected(undefined);
    } catch (e) {
      setEditorText("");
      setEditorOriginal("");
      setEditorVersion("");
      setEditorError(errorMessage(e));
      if (errorMessage(e).includes("二进制")) {
        setEditing("");
        openPreview(path);
      } else {
        setEditing(path);
      }
    } finally {
      setEditorLoading(false);
    }
  };
  const saveEditor = async () => {
    if (!editing || !editorVersion || editorSaving || formatBusy) throw new Error("请等待文件就绪后重试");
    setEditorSaving(true);
    setEditorError("");
    try {
      const version = await api("SaveWorkingDocument", c.id, editing, editorText, editorVersion);
      setEditorVersion(version);
      setEditorOriginal(editorText);
      await refreshWorkingTree();
    } catch (e) {
      setEditorError(errorMessage(e));
      throw e;
    } finally {
      setEditorSaving(false);
    }
  };
  usePendingEdit(hasUnsavedEditor || editorSaving || formatBusy, {
    path: editing || previewPath, busy: editorSaving || formatBusy,
    save: async () => {
      if (hasUnsavedEditor) await saveEditor();
    },
  });
  const refreshWorkingTree = () => refreshWorkingQueries(client, c.id);
  const startCreate = (base: string, kind: "file" | "dir") => {
    setMenu(undefined);
    setNewItemKind(kind);
    const initial = base ? base.replace(/\/+$/, "") + "/" : "";
    setNewFileName(initial);
    setNewFileInitial(initial);
    setNewFileError("");
    setNewFileOpen(true);
  };
  const createFile = async () => {
    const raw = newFileName.trim().replace(/^[\\/]+/, "");
    if (!raw) return;
    if (newItemKind === "file" && newFileInitial && raw === newFileInitial) {
      setNewFileError("请输入文件名，或在末尾添加 / 创建目录。");
      return;
    }
    const directory =
      newItemKind === "dir" ||
      (/[\\/]$/.test(raw) && raw !== newFileInitial);
    const name = raw.replace(/[\\/]+$/, "").replace(/\\/g, "/");
    setNewFileError("");
    try {
      if (directory)
        await api("CreateWorkingDirectory", c.id, name);
      else await api("CreateWorkingFile", c.id, name);
      setNewFileOpen(false);
      setNewFileName("");
      setNewFileInitial("");
      await refreshWorkingTree();
      setTreeSelected(name);
      if (!directory) await openEditor(name);
      else {
        setExpandedFolders((old) => {
          const next = new Set(old);
          const parts = name.split("/");
          next.add("");
          for (let index = 1; index < parts.length; index++)
            next.add(parts.slice(0, index).join("/"));
          return next;
        });
      }
    } catch (e) {
      setNewFileError(errorMessage(e));
    }
  };
  const moveSelection = (from: string, to: string) => {
    const moved = (path: string) => path === from || path.startsWith(from + "/")
      ? to + path.slice(from.length) : path;
    setTreeSelected(moved);
    setPreviewPath(moved);
    setEditing(moved);
    setSelected((old) => old && { ...old, path: moved(old.path) });
  };
  const renameEntry = async () => {
    if (!renameTarget) return;
    setRenameError("");
    try {
      await api("RenameWorkingPath", c.id, renameTarget.path, renameName);
      const parent = renameTarget.path.includes("/")
        ? renameTarget.path.slice(0, renameTarget.path.lastIndexOf("/"))
        : "";
      moveSelection(renameTarget.path, (parent ? parent + "/" : "") + renameName.trim());
      setRenameTarget(undefined);
      await refreshWorkingTree();
    } catch (e) {
      setRenameError(errorMessage(e));
    }
  };
  const removeEntry = (node: FileTreeNode) => {
    setMenu(undefined);
    const affected = (path: string) =>
      path === node.path || (node.isDir && path.startsWith(node.path + "/"));
    if (affected(editing) && (editorSaving || formatBusy)) return;
    const warning = affected(editing) && hasUnsavedEditor ? "未保存的编辑也会丢失。" : "";
    if (!window.confirm("确定删除 " + node.path + "？" + warning + "此操作不可撤销。")) return;
    void execute(async () => {
      await api("DeleteWorkingPath", c.id, node.path);
      if (affected(treeSelected)) setTreeSelected("");
      if (affected(previewPath)) setPreviewPath("");
      if (affected(editing)) setEditing("");
      if (selected && affected(selected.path)) setSelected(undefined);
      await refreshWorkingTree();
    });
  };
  const copyEntry = (node: FileTreeNode, cut: boolean) => {
    setClipboard({ path: node.path, cut });
    setMenu(undefined);
  };
  const pasteInto = (node: FileTreeNode) => {
    if (!clipboard) return;
    const destination = node.isDir
      ? node.path
      : node.path.includes("/")
        ? node.path.slice(0, node.path.lastIndexOf("/"))
        : "";
    setMenu(undefined);
    void execute(async () => {
      await api("CopyWorkingPath", c.id, clipboard.path, destination, clipboard.cut);
      if (clipboard.cut) {
        const base = clipboard.path.slice(clipboard.path.lastIndexOf("/") + 1);
        moveSelection(clipboard.path, destination ? destination + "/" + base : base);
        setClipboard(undefined);
      }
      await refreshWorkingTree();
    });
  };
  const openMenu = (event: ReactMouseEvent, node: FileTreeNode) => {
    event.preventDefault();
    event.stopPropagation();
    setTreeSelected(node.path);
    setMenu({
      x: Math.min(event.clientX, Math.max(8, window.innerWidth - 220)),
      y: Math.min(event.clientY, Math.max(8, window.innerHeight - 540)),
      node,
    });
  };
  const stageNode = (node: FileTreeNode, next: boolean) => {
    setMenu(undefined);
    void stageFiles(
      changedUnder(node),
      next,
    );
  };
  const discardNode = (node: FileTreeNode) => {
    setMenu(undefined);
    if (busy || stagingPaths.size || editorSaving) return;
    setRecovery({ kind: "discard", paths: node.path ? [node.path] : [], all: !node.path, includeUntracked: !node.isDir && node.file?.index === "?", target: "", mode: "mixed" });
  };
  const nodeStaged = (node: FileTreeNode) => {
    const targets = changedUnder(node);
    return targets.length > 0 && targets.every(fullyStaged);
  };
  const ignoreNode = (node: FileTreeNode) => {
    setMenu(undefined);
    void execute(async () => {
      await api("AddToGitignore", c.id, node.path, node.isDir);
      await refreshWorkingTree();
    });
  };
  const forceTrackNode = (node: FileTreeNode) => {
    setMenu(undefined);
    void execute(async () => {
      await api("ForceTrackFile", c.id, node.path);
      await refreshWorkingTree();
    });
  };
  const untrackNode = (node: FileTreeNode) => {
    setMenu(undefined);
    if (
      !window.confirm(
        `${node.isDir ? "递归" : ""}从 Git 索引移除 ${node.path}？磁盘文件会保留。`,
      )
    )
      return;
    void execute(async () => {
      await api("UntrackFile", c.id, node.path, node.isDir);
      await refreshWorkingTree();
    });
  };
  const renderTree = (nodes: FileTreeNode[], depth: number): ReactNode[] =>
    nodes.flatMap((node) => {
      if (node.isDir) {
        const expandable = node.hasChildren ?? node.children.length > 0;
        const expanded = expandable && (fileView === "changes" && !!searchTerm || expandedFolders.has(node.path));
        const scoped = fileView === "all" ? changedUnder(node) : undefined;
        const stats = scoped ? scoped.map(fileStats).reduce((a,b) => ({
          additions:a.additions+b.additions, deletions:a.deletions+b.deletions,
        }), { additions:0, deletions:0 }) : treeStats(node);
        const result = fileView === "all" ? results.get(node.path) : undefined;
        const nextPage = result?.pages.at(-1)?.next ?? -1;
        return [
          <div
            className={`tree-folder status-${folderStatusKind(node)} ${treeSelected === node.path ? "selected" : ""}`}
            key={`folder:${node.path}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => {
              setTreeSelected(node.path);
              if (expandable) toggleTreeFolder(node.path);
            }}
            onContextMenu={(event) => openMenu(event, node)}
          >
            {expandable ? (
              expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />
            ) : <span aria-hidden="true" style={{ display: "inline-block", width: 13 }} />}
            {expanded ? <FolderOpen size={14} /> : <Folder size={14} />}
            <span className="tree-name" title={node.path}>
              {node.name}
            </span>
            {stats.additions > 0 && (
              <span className="tree-stat stat-add">+{stats.additions}</span>
            )}
            {stats.deletions > 0 && (
              <span className="tree-stat stat-del">−{stats.deletions}</span>
            )}
          </div>,
          ...(expanded ? renderTree(node.children, depth + 1) : []),
          ...(expanded && result?.fetching ? [
            <div className="tree-page-action" key={"loading:" + node.path} style={{ paddingLeft: 24 + depth * 14 }}>正在读取目录…</div>,
          ] : []),
          ...(expanded && result?.error ? [
            <button type="button" className="tree-page-action" key={"retry:" + node.path} title={errorMessage(result.error)} style={{ paddingLeft: 24 + depth * 14 }} onClick={result.retry}>读取失败，重试</button>,
          ] : []),
          ...(expanded && nextPage >= 0 && !result?.fetching && !result?.error ? [
            <button type="button" className="tree-page-action" key={"more:" + node.path} style={{ paddingLeft: 24 + depth * 14 }} onClick={() => loadMore(node.path, nextPage)}>加载更多</button>,
          ] : []),
        ];
      }
      const item = node.file!;
      const stats = fileStats(item);
      const changed = isChanged(item);
      const partial = hasStaged(item) && hasUnstaged(item) && !stagingPaths.has(item.path);
      const stageLabel = (partial ? "暂存剩余修改" : fullyStaged(item) ? "取消暂存" : "暂存") + " " + item.path;
      return [
        <div
          className={`desktop-file-row tree-file status-${fileStatusKind(item)} ${file?.path === item.path ? "selected" : ""} ${treeSelected === item.path ? "tree-selected" : ""}`}
          key={`file:${item.path}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onContextMenu={(event) => openMenu(event, node)}
        >
          {changed ? (
            <label
              className="file-stage-toggle"
              title={stageLabel}
            >
              <input
                ref={(el) => { if (el) el.indeterminate = partial; }}
                aria-label={stageLabel}
                type="checkbox"
                checked={fullyStaged(item)}
                disabled={
                  busy ||
                  !!statusError ||
                  !status ||
                  merging ||
                  stagingPaths.has(item.path)
                }
                onChange={() => stage(item)}
              />
            </label>
          ) : (
            <span className="file-stage-spacer" />
          )}
          <button
            title={item.path}
            className="file-name"
            onClick={() => {
              if (modules.has(item.path) && !changed) {
                showModules?.();
                return;
              }
              if (fileView === "all" && !changed) void activateFile(item);
              else selectFile(item);
            }}
          >
            {modules.has(item.path) ? (
              <FolderGit2 size={13} />
            ) : (
              <FileText size={13} />
            )}
            {item.originalPath ? (
              <span
                className="file-rename"
                title={`${item.originalPath} → ${item.path}`}
              >
                <span className="file-rename-old">{item.originalPath}</span>
                <span className="file-rename-arrow">→</span>
                <span>{node.name}</span>
              </span>
            ) : (
              <span>{node.name}</span>
            )}
          </button>
          <span className="file-line-stats">
            {stats.additions > 0 && (
              <span className="stat-add">+{stats.additions}</span>
            )}
            {stats.deletions > 0 && (
              <span className="stat-del">−{stats.deletions}</span>
            )}
          </span>
          {(changed || item.ignored) && (
            <code
              className={
                item.ignored
                  ? "ignored"
                  : item.index === "?" || item.index === "A"
                    ? "added"
                    : item.index === "D" || item.worktree === "D"
                      ? "removed"
                      : ""
              }
              title={
                item.ignored
                  ? "已忽略"
                  : fileStatusKind(item) === "untracked"
                    ? "未跟踪"
                    : fileStatusKind(item) === "renamed"
                      ? "重命名"
                      : fileStatusKind(item) === "added"
                        ? "新增"
                        : fileStatusKind(item) === "deleted"
                          ? "删除"
                          : "修改"
              }
            >
              {item.ignored
                ? "I"
                : item.index === "?"
                  ? "+"
                  : item.worktree.trim() || item.index.trim()}
            </code>
          )}
        </div>,
      ];
    });
  const file = files.find((f) => f.path === selected?.path);
  const selectedSide = file
    ? selected?.staged
      ? hasStaged(file)
      : !hasUnstaged(file)
    : false;
  const activeFile = file
    ? { path: file.path, staged: selectedSide }
    : undefined;
  const infoPath = previewPath || editing || activeFile?.path || "";
  useWorkingRevision(c.id, tab === "history" || editing ? "" : infoPath);
  const fileInfo = useQuery({
    queryKey: ["git", "file-info", c.id, infoPath],
    queryFn: () => api("InspectWorkingFile", c.id, infoPath),
    enabled: tab !== "history" && !!infoPath,
  });
  const infoLanguage =
    languageOverrides[infoPath] || detectLanguage(infoPath);
  const preview = useQuery({
    queryKey: ["git", "file-preview", c.id, previewPath],
    queryFn: () => api("ReadWorkingFilePreview", c.id, previewPath),
    enabled:
      tab !== "history" &&
      !!previewPath &&
      ["image", "audio", "video"].includes(
        fileInfo.data?.previewKind || "",
      ) &&
      !fileInfo.data?.tooLarge,
  });
  const previewText = useQuery({
    queryKey: ["git", "file-text", c.id, previewPath],
    queryFn: () => api("GitFileContent", c.id, previewPath),
    enabled:
      tab !== "history" &&
      !!previewPath &&
      fileInfo.data?.previewKind === "text" &&
      !!fileInfo.data?.editable,
  });
  useEffect(() => {
    const info = fileInfo.data;
    if (!activeFile || editing || !info || info.path !== activeFile.path) return;
    if (info.previewKind !== "text") setPreviewPath(activeFile.path);
  }, [activeFile?.path, editing, fileInfo.data]);
  const diff = useQuery({
    queryKey: ["git", "diff", c.id, activeFile?.path, activeFile?.staged],
    queryFn: () => api("GitDiff", c.id, activeFile!.path, activeFile!.staged),
    enabled: tab !== "history" && !editing && !previewPath && !!activeFile,
  });
  const activeRawStats = file
    ? {
        additions:
          (selectedSide ? file.indexAdditions : file.worktreeAdditions) || 0,
        deletions:
          (selectedSide ? file.indexDeletions : file.worktreeDeletions) || 0,
      }
    : { additions: 0, deletions: 0 };
  const activeFilteredStats = diffStats(diff.data || "");
  const activeIgnored = Math.max(
    0,
    activeRawStats.additions +
      activeRawStats.deletions -
      activeFilteredStats.insertions -
      activeFilteredStats.deletions,
  );
  const {
    history, commit, commitDiff, commitDiffFiltered, historyFiles,
    historyDisplayText, historyRawStats, historyIgnored, historyFileInfo, historyMedia, historyBinary,
  } = useCommitHistory(c.id, tab === "history", commitHash, historyFile);
  const account = st.accounts.find((a) => a.id === accountID),
    profile = effectiveCommitIdentity(
      st,
      c,
      st.profiles.find((p) => p.accountId === accountID),
      !!accountID,
    );
  const stage = (f: FileStatus) => void stageFiles([f], !fullyStaged(f));
  const editingFile = files.find((f) => f.path === editing);
  const editStats = editingFile ? fileStats(editingFile) : { additions: 0, deletions: 0 };
  const editorLanguage =
    languageOverrides[editing] || detectLanguage(editing);
  const editable = (f?: FileStatus) =>
    !!f && f.worktree !== "D" && f.index !== "D";
  const openWorking = (path: string, kind: string) => {
    void execute(() =>
      api("OpenWorkingPath", c.id, path, kind),
    );
  };
  const newEntryRaw = newFileName.trim().replace(/^[\\/]+/, "");
  const newEntryIsDirectory =
    newItemKind === "dir" ||
    (/[\\/]$/.test(newEntryRaw) && newEntryRaw !== newFileInitial);
  const changeFormat = (encoding: string, lineEnding: string) => {
    if (!infoPath || formatBusy || editorSaving || editorLoading) return;
    if (editing && editorText !== editorOriginal) {
      window.alert("文件还有未保存的修改，请先保存后再切换编码或换行符。");
      return;
    }
    void execute(async () => {
      setFormatBusy(true);
      try {
        await api("SetWorkingFileFormat", c.id, infoPath, encoding, lineEnding);
        await refreshWorkingTree();
        if (editing) {
          const document = await api("ReadWorkingDocument", c.id, editing);
          setEditorText(document.content);
          setEditorOriginal(document.content);
          setEditorVersion(document.version);
        }
      } finally {
        setFormatBusy(false);
      }
    });
  };
  return (
    <div
      className={`desktop-workspace ${(tab === "history" ? commit : activeFile || editing || previewPath) ? "has-file" : ""} ${tab === "changes" && status && files.length === 0 ? "clean-state" : ""}`}
    >
      {tab !== "history" &&
        fileBarSlot &&
        fileInfo.data &&
        createPortal(
          <FileStatusBar
            info={fileInfo.data}
            busy={formatBusy || editorSaving || editorLoading}
            language={infoLanguage}
            wordWrap={wordWrap}
            onChange={changeFormat}
            onLanguage={(language) =>
              setLanguageOverrides((old) => ({ ...old, [infoPath]: language }))
            }
            onToggleWrap={() => setWordWrap((value) => !value)}
            onOpenDefault={() => openWorking(fileInfo.data!.path, "default")}
            onReveal={() => openWorking(fileInfo.data!.path, "reveal")}
          />,
          fileBarSlot,
        )}
      {tab === "history" &&
        fileBarSlot &&
        historyFile &&
        historyFileInfo.data &&
        createPortal(
          <FileStatusBar
            info={historyFileInfo.data}
            busy={false}
            language={detectLanguage(historyFile)}
            wordWrap={wordWrap}
            readOnly
            onToggleWrap={() => setWordWrap((value) => !value)}
            onOpenDefault={() => {}}
            onReveal={() => {}}
          />,
          fileBarSlot,
        )}
      <aside className="desktop-sidebar">
        <div className="desktop-tabs" role="tablist" aria-label="仓库内容">
          <button
            role="tab"
            aria-selected={tab === "changes"}
            className={tab === "changes" ? "active" : ""}
            onClick={() => setTab("changes")}
          >
            <FileText size={14} />
            变更{files.length > 0 && <span>{files.length}</span>}
          </button>
          <button
            role="tab"
            aria-selected={tab === "files"}
            className={tab === "files" ? "active" : ""}
            onClick={() => setTab("files")}
          >
            <Files size={14} />
            文件
          </button>
          <button
            role="tab"
            aria-selected={tab === "history"}
            className={tab === "history" ? "active" : ""}
            onClick={() => setTab("history")}
          >
            <Clock3 size={14} />
            历史
          </button>
        </div>
        {tab !== "history" ? (
          <>
            {(conflictCount>0||status?.operation==="merge")&&<button className="rb-conflicts" onClick={showConflicts}>冲突文件 · {conflictCount}　{conflictCount?"处理冲突":"完成合并"}</button>}
            <label className="file-filter">
              <Search size={14} />
              <input
                aria-label="筛选文件"
                placeholder={fileView === "all" ? "筛选已加载文件…" : "筛选文件…"}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            <div className="file-count">
              {fileView === "changes" && (
                <input
                  type="checkbox"
                  aria-label="将全部变更加入提交"
                  ref={(el) => {
                    if (el) el.indeterminate = files.some((f) => stagingPaths.has(f.path) ? stageOverrides[f.path] : hasStaged(f)) && !files.every(fullyStaged);
                  }}
                  disabled={merging || busy || !!statusError || !status || stagingPaths.size > 0 || !files.length}
                  checked={
                    !!files.length &&
                    files.every(fullyStaged)
                  }
                  onChange={(e) => {
                    void stageFiles(files, e.target.checked);
                  }}
                />
              )}
              <span>
                {fileView === "all"
                  ? trackedCount.data === undefined
                    ? trackedCount.isError ? "跟踪数暂不可用" : "正在统计跟踪数…"
                    : `${trackedCount.data > 10000 ? "10000+" : trackedCount.data} 个跟踪文件`
                  : status
                    ? `${files.length} 个变更文件`
                    : "正在读取变更…"}
              </span>
              <button className="tree-toggle-button" title="丢弃全部未提交修改" aria-label="丢弃全部未提交修改" disabled={merging || busy || !!statusError || !status || stagingPaths.size > 0 || editorSaving} onClick={() => setRecovery({ kind: "discard", paths: [], all: true, includeUntracked: false, target: "", mode: "mixed" })}><Undo2 size={13} /></button>
              <button
                type="button"
                className="new-file-button"
                title="新建文件"
                onClick={() => startCreate(createBase, "file")}
              >
                <FilePlus2 size={13} />
                新建
              </button>
              {fileView === "all" && (
                <>
                  <button type="button" className="tree-toggle-button" title="显示忽略项" aria-label="显示忽略项" aria-pressed={includeIgnored} onClick={() => {
                    toggleIgnored();
                  }}>{includeIgnored ? <Eye size={13} /> : <EyeOff size={13} />}</button>
                  <button
                    type="button"
                    className="tree-toggle-button"
                    title="展开前两层目录（最多 24 个目录），更深处可手动展开"
                    aria-label="展开全部（前两层）"
                    disabled={isExpandingTree}
                    onClick={() => void expandAllTree()}
                  >
                    <ChevronsDown size={13} />
                  </button>
                  <button
                    type="button"
                    className="tree-toggle-button"
                    title="折叠全部"
                    aria-label="折叠全部"
                    onClick={collapseAllTree}
                  >
                    <ChevronsUp size={13} />
                  </button>
                </>
              )}
            </div>
            {stageError && <div className="desktop-stage-error" role="alert">{stageError}</div>}
            <div
              className="desktop-file-list"
              onContextMenu={(event) => {
                if (
                  (event.target as Element).closest(
                    ".desktop-file-row, .tree-folder",
                  )
                )
                  return;
                event.preventDefault();
                setTreeSelected("");
                setMenu({
                  x: Math.min(
                    event.clientX,
                    Math.max(8, window.innerWidth - 220),
                  ),
                  y: Math.min(
                    event.clientY,
                    Math.max(8, window.innerHeight - 360),
                  ),
                  node: {
                    name: "",
                    path: "",
                    isDir: true,
                    children: [],
                  },
                });
              }}
            >
              {renderTree(tree, 0)}
              {fileView === "changes" && !filtered.length && !!files.length && (
                <p className="desktop-list-empty">没有匹配的文件</p>
              )}
            </div>
            <CommitForm checkout={c} state={st} profile={profile} remote={remote}
              branch={status?.branch} configure={configure} execute={execute}
              disabled={busy || stagingPaths.size > 0 || verifying || merging || !!statusError}
              stagedCount={staged.length} />
          </>
        ) : (
          <div className="desktop-history-list">
            {history.isPending ? (
              <Loading />
            ) : history.isError ? (
              <ErrorNotice message={errorMessage(history.error)} />
            ) : history.data?.length ? (
              history.data.map((item) => {
                const labels = commitPills(item);
                return (
                <button
                  className={commit?.hash === item.hash ? "selected" : ""}
                  key={item.hash}
                  onClick={() => { setCommitHash(item.hash); setHistoryFile(""); setCollapsedFolders(new Set()); }}
                >
                  <GitCommitHorizontal size={16} />
                  <span>
                    <strong>{item.subject}</strong>
                    {labels.length > 0 && (
                      <span className="commit-labels">
                        {labels.map((label) => (
                          <span
                            key={label.key}
                            className={label.className}
                            title={label.title}
                          >
                            {label.label}
                          </span>
                        ))}
                      </span>
                    )}
                    <small>
                      {item.author} · <RelativeTime date={item.date} />
                    </small>
                    <small className="history-stats">
                      <span>{item.files} 个文件</span>
                      <span className="stat-add">+{item.insertions}</span>
                      <span className="stat-del">−{item.deletions}</span>
                    </small>
                  </span>
                </button>
                );
              })
            ) : (
              <p className="desktop-list-empty">还没有提交记录</p>
            )}
          </div>
        )}
      </aside>
      <main className="desktop-detail">
        {statusError ? (
          <div className="desktop-block-error">
            <ErrorNotice message={statusError} />
          </div>
        ) : tab === "history" ? (
          commit ? (
            <>
              <div className="desktop-diff-header">
                <GitCommitHorizontal size={16} />
                <strong>{commit.subject}</strong>
                <code>{commit.hash.slice(0, 7)}</code>
                <button disabled={busy || stagingPaths.size > 0 || editorSaving} onClick={() => setRecovery({ kind: "reset", paths: [], all: false, includeUntracked: false, target: commit.hash, mode: "mixed" })}><RotateCcw size={14} />重置到此提交…</button>
                {(!historyFile ||
                  historyFileInfo.data?.previewKind === "text") && (
                  <button
                    className="diff-edit-button"
                    onClick={() =>
                      setDiffMode((mode) =>
                        mode === "split" ? "unified" : "split",
                      )
                    }
                  >
                    <Columns2 size={14} />
                    {diffMode === "split" ? "统一差异" : "并排差异"}
                  </button>
                )}
              </div>
              <div className="desktop-commit-info">
                {commit.author} &lt;{commit.email}&gt; ·{" "}
                {new Date(commit.date).toLocaleString("zh-CN")}
              </div>
              {commitDiff.isPending || commitDiffFiltered.isPending ? (
                <Loading />
              ) : commitDiff.isError ? (
                <ErrorNotice message={errorMessage(commitDiff.error)} />
              ) : commitDiffFiltered.isError ? (
                <ErrorNotice message={errorMessage(commitDiffFiltered.error)} />
              ) : (
                <div className="desktop-history-content">
                  <nav className="desktop-history-tree" aria-label="提交文件树">
                    <div className="history-tree-heading">文件变更 <span>{historyFiles.length}</span></div>
                    <button className={!historyFile ? "selected" : ""} onClick={() => setHistoryFile("")}>
                      <Files size={14} />
                      全部文件
                    </button>
                    {historyFiles.flatMap(({ path, kind }, index) => {
                      const parts = path.split("/");
                      const folders = parts.slice(0, -1);
                      const visible = folders.every((_, level) => !collapsedFolders.has(folders.slice(0, level + 1).join("/")));
                      const previous = historyFiles[index - 1]?.path.split("/") || [];
                      const folderRows = folders.flatMap((name, level) => {
                        const folderPath = folders.slice(0, level + 1).join("/");
                        if (previous.slice(0, level + 1).join("/") === folderPath || folders.slice(0, level).some((_, parent) => collapsedFolders.has(folders.slice(0, parent + 1).join("/")))) return [];
                        return <button key={`folder:${folderPath}`} className="history-folder" style={{ paddingLeft: 10 + level * 13 }} aria-expanded={!collapsedFolders.has(folderPath)} onClick={() => setCollapsedFolders((old) => { const next = new Set(old); if (next.has(folderPath)) next.delete(folderPath); else next.add(folderPath); return next; })}>
                          <ChevronDown size={13} className={collapsedFolders.has(folderPath) ? "collapsed" : ""} /><span>{name}</span>
                        </button>;
                      });
                      return [...folderRows, ...(visible ? [<button key={`file:${path}`} className={`history-file-${kind}${historyFile === path ? " selected" : ""}`} style={{ paddingLeft: 10 + folders.length * 13 }} title={path} onClick={() => setHistoryFile(path)}>
                        <FileText size={14} /><span>{parts.at(-1)}</span>
                      </button>] : [])];
                    })}
                  </nav>
                  {historyFile && historyFileInfo.isPending ? (
                    <Loading />
                  ) : historyFile && historyFileInfo.isError ? (
                    <ErrorNotice message={errorMessage(historyFileInfo.error)} />
                  ) : historyFile &&
                    historyFileInfo.data?.previewKind === "unsupported" ? (
                    <BinaryDiffPane
                      info={historyFileInfo.data}
                      diff={historyBinary.data}
                      loading={historyBinary.isFetching}
                      error={
                        historyBinary.isError
                          ? errorMessage(historyBinary.error)
                          : ""
                      }
                    />
                  ) : historyFile &&
                    ["image", "audio", "video"].includes(
                      historyFileInfo.data?.previewKind || "",
                    ) ? (
                    <CommitMediaPreview
                      info={historyFileInfo.data!}
                      preview={historyMedia.data}
                      loading={historyMedia.isFetching}
                      error={
                        historyMedia.isError
                          ? errorMessage(historyMedia.error)
                          : ""
                      }
                    />
                  ) : diffMode === "split" ? (
                    <SplitDiffView
                      text={historyDisplayText}
                      language={detectLanguage(historyFile)}
                      wordWrap={wordWrap}
                    />
                  ) : (
                    <DiffViewer
                      key={commit.hash + historyFile}
                      text={historyDisplayText}
                      stats={historyRawStats}
                      ignored={historyIgnored}
                      wordWrap={wordWrap}
                    />
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="desktop-empty-detail">
              <Clock3 size={36} strokeWidth={1.3} />
              <h2>提交历史</h2>
              <p>在左侧选择一个提交，查看完整差异。</p>
            </div>
          )
        ) : editing ? (
          <DocumentEditor key={editing} editing={editing} editorText={editorText}
            editorLanguage={editorLanguage} wordWrap={wordWrap} editStats={editStats}
            dirty={hasUnsavedEditor} editorLoading={editorLoading} editorSaving={editorSaving}
            editorError={editorError} readOnly={formatBusy || editorSaving || !editorVersion}
            setEditorText={setEditorText} closeEditor={closeEditor} saveEditor={() => void saveEditor().catch(() => { /* shown inline */ })} />
        ) : previewPath ? (
          <FilePreviewPane
            path={previewPath}
            info={fileInfo.data}
            preview={preview.data}
            text={previewText.data}
            language={infoLanguage}
            wordWrap={wordWrap}
            loading={
              fileInfo.isPending ||
              preview.isFetching ||
              previewText.isFetching
            }
            error={
              fileInfo.isError
                ? errorMessage(fileInfo.error)
                : preview.isError
                  ? errorMessage(preview.error)
                  : previewText.isError
                    ? errorMessage(previewText.error)
                    : ""
            }
            onClose={() => {
              setPreviewPath("");
              setSelected(undefined);
            }}
            onEdit={() => void openEditor(previewPath)}
            onOpenDefault={() => openWorking(previewPath, "default")}
            onReveal={() => openWorking(previewPath, "reveal")}
          />
        ) : activeFile ? (
          <>
            <div className="desktop-diff-header">
              <button
                className="desktop-back"
                aria-label="返回变更列表"
                onClick={() => setSelected(undefined)}
              >
                <ArrowLeft size={16} />
              </button>
              <FileText size={16} />
              <strong>
                {file?.originalPath
                  ? `${file.originalPath} → ${activeFile.path}`
                  : activeFile.path}
              </strong>
              {file && hasStaged(file) && hasUnstaged(file) ? (
                <div className="diff-sides" role="group" aria-label="选择差异">
                  <button aria-pressed={!selectedSide} onClick={() => setSelected({path: file.path, staged: false})}>工作区</button>
                  <button aria-pressed={selectedSide} onClick={() => setSelected({path: file.path, staged: true})}>已暂存</button>
                  {selectedSide && <button disabled={busy || merging || !!statusError || stagingPaths.has(file.path)}
                    onClick={() => void stageFiles([file], false)}>取消暂存</button>}
                </div>
              ) : <span>{activeFile.staged ? "已暂存" : "工作区"}</span>}
              {file && (
                <span className="file-line-stats">
                  {activeRawStats.additions > 0 && (
                    <span className="stat-add">
                      +{activeRawStats.additions}
                    </span>
                  )}
                  {activeRawStats.deletions > 0 && (
                    <span className="stat-del">
                      −{activeRawStats.deletions}
                    </span>
                  )}
                </span>
              )}
              <button
                className="diff-edit-button"
                onClick={() =>
                  setDiffMode((mode) =>
                    mode === "split" ? "unified" : "split",
                  )
                }
              >
                <Columns2 size={14} />
                {diffMode === "split" ? "统一差异" : "并排差异"}
              </button>
              <button
                className="diff-edit-button"
                title="显示完整文件内容"
                onClick={() => openPreview(activeFile.path)}
              >
                <Eye size={14} />
                完整文件
              </button>
              <button
                className="diff-edit-button"
                disabled={!editable(file)}
                aria-label="在应用中编辑文件"
                title={editable(file) ? "在应用中编辑文件" : "该文件不可编辑"}
                onClick={() => void openEditor(activeFile.path)}
              >
                <Pencil size={14} />
                编辑
              </button>
            </div>
            {diff.isPending ? (
              <Loading />
            ) : diff.isError ? (
              <ErrorNotice message={errorMessage(diff.error)} />
            ) : diff.data || activeIgnored > 0 ? (
              diffMode === "split" && diff.data ? (
                <SplitDiffView
                  text={diff.data}
                  language={infoLanguage}
                  wordWrap={wordWrap}
                />
              ) : (
                <DiffViewer
                  key={activeFile.path + activeFile.staged}
                  text={diff.data || ""}
                  stats={activeRawStats}
                  ignored={activeIgnored}
                  showFileHeaders={false}
                  wordWrap={wordWrap}
                />
              )
            ) : (
              <div className="desktop-empty-detail">
                <FileText size={32} />
                <h2>暂无文本差异</h2>
                <p>
                  可能仅更改了换行符、文件名或属性。
                </p>
              </div>
            )}
          </>
        ) : (
          <div className="desktop-start">
            <h2>
              {!status
                ? "正在读取仓库…"
                : files.length
                  ? "查看你的修改"
                  : "没有本地变更"}
            </h2>
            <p className="desktop-checkout-path">{displayRepositoryPath(c.path)}</p>
            {files.length > 0 && <p>选择左侧文件查看差异。</p>}
            <div className="desktop-next-actions">
              <ActionRow
                title="在外部编辑器中打开仓库"
                action="打开编辑器"
                onClick={() =>
                  void execute(() => api("OpenCheckout", c.id, "editor"))
                }
              />
              <ActionRow
                title="在文件夹中查看仓库"
                action="打开文件夹"
                onClick={() =>
                  void execute(() => api("OpenCheckout", c.id, "folder"))
                }
              />
              {row.repository && (
                <ActionRow
                  title="在 GitHub 中查看仓库"
                  action="查看 GitHub"
                  onClick={openRepository}
                />
              )}
            </div>
            {!remote ? (
              <p className="desktop-context-note">
                请选择有效的 remote 并确认身份。
                <button onClick={configure}>仓库设置</button>
              </p>
            ) : !profile ? (
              <p className="desktop-context-note">
                此本地副本尚未绑定提交身份。
                <button onClick={configure}>配置身份</button>
              </p>
            ) : account?.status === "auth_required" ? (
              <p className="desktop-context-note">
                {account.login} 需要重新授权；本地提交仍可使用。
                <button onClick={accountSettings}>管理账号</button>
              </p>
            ) : null}
          </div>
        )}
      </main>
      {recovery && <GitRecoveryModal
        checkout={c}
        initialRequest={recovery}
        unsavedEditor={hasUnsavedEditor ? editing : undefined}
        onClose={() => setRecovery(undefined)}
        onApplied={async (plan, request) => {
          if ((request.kind === "reset" && request.mode === "hard") || (request.kind === "discard" && (request.all || plan.files.some((f) => f.path === editing)))) {
            setEditing(""); setEditorText(""); setEditorOriginal(""); setEditorVersion(""); setEditorError("");
          }
          setSelected(undefined); setPreviewPath(""); setStageOverrides({});
          await refreshWorkingQueries(client, c.id, true);
        }}
      />}
      <FileContextMenu
        menu={menu}
        setMenu={setMenu}
        rootPath={c.path}
        clipboard={clipboard}
        stageNode={stageNode}
        discardNode={discardNode}
        nodeStaged={nodeStaged}
        ignoreNode={ignoreNode}
        forceTrackNode={forceTrackNode}
        untrackNode={untrackNode}
        openWorking={openWorking}
        startCreate={startCreate}
        pasteInto={pasteInto}
        copyEntry={copyEntry}
        setRenameTarget={setRenameTarget}
        setRenameName={setRenameName}
        setRenameError={setRenameError}
        removeEntry={removeEntry}
        openPreview={openPreview}
        openEditor={openEditor}
        editable={editable}
        hasChanges={(node) => changedUnder(node).length > 0}
      />
      {newFileOpen && (
        <Modal
          title="新建文件或目录"
          onClose={() => setNewFileOpen(false)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void createFile();
            }}
          >
            <Field
              label={newEntryIsDirectory ? "目录路径" : "文件路径"}
              hint="相对仓库根目录；路径以 / 或 \\ 结尾时创建目录。"
            >
              <input
                autoFocus
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                placeholder={
                  newEntryIsDirectory ? "src/new-folder/" : "src/new.ts"
                }
              />
            </Field>
            {newFileError && (
              <div className="desktop-stage-error" role="alert">
                {newFileError}
              </div>
            )}
            <div className="form-actions">
              <button type="button" onClick={() => setNewFileOpen(false)}>
                <X size={14} />
                取消
              </button>
              <button className="primary" disabled={!newFileName.trim()}>
                {newEntryIsDirectory ? (
                  <FolderPlus size={14} />
                ) : (
                  <FilePlus2 size={14} />
                )}
                {newEntryIsDirectory ? "创建目录" : "创建文件"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {renameTarget && (
        <Modal
          title="重命名"
          onClose={() => setRenameTarget(undefined)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void renameEntry();
            }}
          >
            <Field label="新名称" hint={renameTarget.path}>
              <input
                autoFocus
                value={renameName}
                onChange={(e) => setRenameName(e.target.value)}
              />
            </Field>
            {renameError && (
              <div className="desktop-stage-error" role="alert">
                {renameError}
              </div>
            )}
            <div className="form-actions">
              <button
                type="button"
                onClick={() => setRenameTarget(undefined)}
              >
                <X size={14} />
                取消
              </button>
              <button
                className="primary"
                disabled={!renameName.trim() || renameName === renameTarget.name}
              >
                <Pencil size={14} />
                重命名
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
function RelativeTime({ date }: { date: string }) {
  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return <>{date}</>;
  const seconds = Math.max(0, Math.floor((Date.now() - value.getTime()) / 1000));
  if (seconds < 60) return <>刚刚</>;
  if (seconds < 3600) return <>{Math.floor(seconds / 60)} 分钟前</>;
  if (seconds < 86400) return <>{Math.floor(seconds / 3600)} 小时前</>;
  if (seconds < 7 * 86400) return <>{Math.floor(seconds / 86400)} 天前</>;
  return <>{value.toLocaleDateString("zh-CN")}</>;
}



