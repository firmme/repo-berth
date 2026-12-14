import type {
  State,
  Task,
  Settings,
  Profile,
  Binding,
  Group,
  Authorization,
  Email,
  GitStatus,
  Commit,
  Branch,
  FileEntry,
  WorkingTreePage,
  RemoteCheck,
  LineEndingRisk,
  ThirdPartyNotices,
  WorkingFileInfo,
  WorkingFilePreview,
  CommitBinaryDiff,
  CheckoutHealth,
  RecoveryRequest,
  RecoveryPlan,
} from "./types";
import { emptyState } from "./types";

type NativeHost = {
  chrome?: { webview?: { postMessage?: unknown } };
  webkit?: { messageHandlers?: { external?: { postMessage?: unknown } } };
  wails?: { invoke?: unknown };
  _wails?: { environment?: { OS?: string } };
};
const native = (typeof window === "undefined"
  ? {}
  : window) as unknown as NativeHost;
export const isDesktop = Boolean(
  native.chrome?.webview?.postMessage ||
    native.webkit?.messageHandlers?.external?.postMessage ||
    native.wails?.invoke ||
    native._wails?.environment?.OS,
);
import type { Entry, Revision, Change } from "./cloud";
import type { Plan, Conflict } from "./merge";
import type { Module } from "./submodules";
interface Methods {
  ListSubmodules: (id: string) => Module[];
  PreviewSubmoduleUpdate: (id: string, paths: string[]) => Module[];
  UpdateSubmodules: (
    id: string,
    items: { path: string; version: string; account: string }[],
    recursive: boolean,
  ) => string;
  OpenSubmodule: (id: string, path: string) => string;
  CloneWithSubmodules: (
    source: string,
    account: string,
    profile: string,
    dest: string,
    direct: boolean,
    recursive: boolean,
  ) => string;
  PreviewMerge: (id: string, source: string) => Plan;
  StartMerge: (id: string, remote: string, plan: Plan) => string;
  MergeStatus: (id: string) => {
    operation: string;
    files: string[];
    staged: string[];
    version: string;
  };
  ReadConflict: (id: string, file: string) => Conflict;
  ResolveConflict: (
    id: string,
    file: string,
    version: string,
    action: string,
    content: string,
  ) => void;
  FinishMerge: (
    id: string,
    remote: string,
    version: string,
    message: string,
    abort: boolean,
  ) => void;
  CloudBranches: (
    id: string,
    a: string,
  ) => {
    default_branch: string;
    branches: { name: string; commit: { sha: string } }[];
  };
  CloudTree: (
    id: string,
    a: string,
    sha: string,
    root: boolean,
  ) => { tree: Entry[]; truncated: boolean };
  CloudFile: (
    id: string,
    a: string,
    sha: string,
  ) => { kind: string; data: string };
  CloudHistory: (
    id: string,
    a: string,
    sha: string,
    page: number,
  ) => Revision[];
  CloudCommitDetail: (
    id: string,
    a: string,
    sha: string,
    page: number,
  ) => { files: Change[]; stats: { additions: number; deletions: number } };
  Snapshot: () => State;
  SaveSettings: (settings: Settings) => void;
  GitVersion: () => string;
  PickDirectory: () => string;
  StartAuthorization: (
    sessionOnly: boolean,
    reauthorizeID: string,
  ) => Authorization;
  AccountEmails: (id: string) => Email[];
  ConnectToken: (
    token: string,
    sessionOnly: boolean,
    replaceID: string,
  ) => string;
  GitHubCLIAccounts: () => { login: string; active: boolean; state: string }[];
  ConnectGitHubCLI: (
    login: string,
    replaceID: string,
    browserLogin: boolean,
  ) => string;
  RecoverAuthorization: (taskID: string, sessionOnly: boolean) => string;
  RetryCredentialCleanup: () => string;
  OpenGitHubPage: (kind: string) => void;
  UpdateAccount: (id: string, note: string, color: string) => void;
  RemoveAccount: (id: string) => void;
  SaveProfile: (profile: Profile) => string;
  DeleteProfile: (id: string) => void;
  SyncRepositories: (id: string) => string;
  ImportCheckout: (path: string) => string;
  ImportPlainDirectory: (path: string) => string;
  ForgetCheckouts: (ids: string[]) => void;
  SetCheckoutIdentity: (id: string, name: string, email: string) => void;
  ForgetCheckout: (id: string) => void;
  ScanDirectory: (path: string) => string;
  BindRepository: (binding: Binding) => void;
  SetAccessAccount: (
    checkoutID: string,
    remote: string,
    accountID: string,
  ) => void;
  CloneRepository: (
    repoID: string,
    accountID: string,
    profileID: string,
    dest: string,
  ) => string;
  CloneFromURL: (
    url: string,
    accountID: string,
    profileID: string,
    dest: string,
  ) => string;
  ShareRepository: (
    checkoutID: string,
    accountID: string,
    name: string,
    description: string,
    isPrivate: boolean,
  ) => string;
  ToggleFavorite: (id: string) => void;
  MarkVisited: (id: string) => void;
  SaveGroup: (group: Group) => string;
  DeleteGroup: (id: string) => void;
  ChangeRemote: (
    id: string,
    operation: "add" | "edit" | "remove",
    name: string,
    expected: string,
    address: string,
  ) => void;
  ConvertRemoteHTTPS: (id: string, remote: string) => void;
  OpenCheckout: (id: string, kind: string) => void;
  OpenRepository: (id: string) => void;
  OpenCheckoutGitHub: (id: string, remote: string) => void;
  GitStatus: (id: string) => GitStatus;
  CheckoutHealth: (id: string) => CheckoutHealth;
  GitFiles: (id: string) => FileEntry[];
  GitTreeChildren: (id: string, dir: string, offset: number, ignored: boolean) => WorkingTreePage;
  GitTreeCount: (id: string) => number;
  CheckRemoteUpdate: (id: string, remote: string) => RemoteCheck;
  GitDiff: (id: string, file: string, staged: boolean) => string;
  GitHistory: (id: string) => Commit[];
  GitCommitDiff: (id: string, hash: string) => string;
  GitCommitDiffFiltered: (id: string, hash: string) => string;
  GitCommitFileInfo: (
    id: string,
    hash: string,
    file: string,
  ) => WorkingFileInfo;
  GitCommitFilePreview: (
    id: string,
    hash: string,
    file: string,
  ) => WorkingFilePreview;
  GitCommitBinaryDiff: (
    id: string,
    hash: string,
    file: string,
  ) => CommitBinaryDiff;
  CheckLineEndingRisks: (id: string, files: string[]) => LineEndingRisk[];
  FixLineEndings: (id: string, files: string[]) => void;
  GitBranches: (id: string) => Branch[];
  StageFile: (id: string, file: string, stage: boolean) => void;
  StageFiles: (id: string, files: string[], stage: boolean) => void;
  PreviewGitRecovery: (id: string, request: RecoveryRequest) => RecoveryPlan;
  ApplyGitRecovery: (
    id: string,
    request: RecoveryRequest,
    fingerprint: string,
  ) => void;
  GitFileContent: (id: string, file: string) => string;
  ReadWorkingDocument: (
    id: string,
    file: string,
  ) => { content: string; version: string };
  SaveWorkingDocument: (
    id: string,
    file: string,
    content: string,
    version: string,
  ) => string;
  CreateWorkingFile: (id: string, file: string) => void;
  CreateWorkingDirectory: (id: string, path: string) => void;
  RenameWorkingPath: (id: string, path: string, name: string) => void;
  DeleteWorkingPath: (id: string, path: string) => void;
  CopyWorkingPath: (
    id: string,
    source: string,
    destinationDir: string,
    cut: boolean,
  ) => void;
  OpenWorkingPath: (id: string, path: string, kind: string) => void;
  InspectWorkingFile: (id: string, file: string) => WorkingFileInfo;
  ReadWorkingFilePreview: (id: string, file: string) => WorkingFilePreview;
  SetWorkingFileFormat: (
    id: string,
    file: string,
    encoding: string,
    lineEnding: string,
  ) => void;
  AddToGitignore: (id: string, file: string, directory: boolean) => void;
  ForceTrackFile: (id: string, file: string) => void;
  UntrackFile: (id: string, file: string, recursive: boolean) => void;
  CommitChanges: (id: string, remote: string, message: string) => string;
  SwitchBranch: (id: string, name: string, create: boolean) => string;
  GitNetwork: (id: string, remote: string, operation: string) => string;
  CancelTask: (id: string) => void;
  ThirdPartyNotices: () => ThirdPartyNotices;
  OpenLink: (url: string) => void;
  CheckForUpdates: () => void;
}
export async function api<K extends keyof Methods>(
  name: K,
  ...args: Parameters<Methods[K]>
): Promise<ReturnType<Methods[K]>> {
  if (!isDesktop) {
    if (name === "Snapshot")
      return structuredClone(emptyState) as ReturnType<Methods[K]>;
    throw new Error("DESKTOP_REQUIRED: 此操作需要在 Repo Berth 桌面应用中执行");
  }
  const { Call } = await import("@wailsio/runtime");
  return Call.ByName(`repo-berth/internal/service.Service.${name}`, ...args);
}
export async function onStateChanged(
  callback: () => void,
  onTaskFinished: (task: Task) => void,
): Promise<() => void> {
  if (!isDesktop) return () => {};
  const { Events } = await import("@wailsio/runtime");
  const offState = Events.On("state:changed", callback);
  const offTask = Events.On("task:updated", ({ data }) => {
    const task = data as Task;
    if (task?.id && task.state !== "queued" && task.state !== "running") onTaskFinished(task);
  });
  return () => { offState(); offTask(); };
}
export async function onAppActivated(
  callback: () => void,
): Promise<() => void> {
  if (!isDesktop) return () => {};
  const { Events } = await import("@wailsio/runtime");
  const offSecond = Events.On("app:second-instance", callback);
  const focus = () => callback();
  window.addEventListener("focus", focus);
  return () => {
    offSecond();
    window.removeEventListener("focus", focus);
  };
}
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  if (e && typeof e === "object" && "message" in e) return String(e.message);
  return "操作失败，请重试";
}


