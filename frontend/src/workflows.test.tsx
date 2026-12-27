// @vitest-environment jsdom
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { AccountsView, SettingsView } from "./settings";
import { CloneForm } from "./repository";
import { DocumentEditor } from "./document-editor";
import { DirectoryField } from "./components";
import { emptyState, type State, type Task } from "./types";
import type { Execute } from "./App";
import App from "./App";
import { useUI } from "./ui";

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  refresh: [] as (() => void)[],
}));
vi.mock("./api", () => ({
  api: mocks.api,
  isDesktop: true,
  onStateChanged: async (refresh: () => void) => {
    mocks.refresh.push(refresh);
    return () => {};
  },
  onAppActivated: async (callback: () => void) => {
    window.addEventListener("focus", callback);
    return () => window.removeEventListener("focus", callback);
  },
  errorMessage: (error: unknown) =>
    error instanceof Error ? error.message : String(error),
}));

const clients: QueryClient[] = [];
function mount(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  );
}
const execute: Execute = async (action) => {
  await action();
};
function fixture(): State {
  return {
    ...structuredClone(emptyState),
    githubAuthConfigured: true,
    settings: { ...emptyState.settings, clientId: "test-client" },
    accounts: [
      {
        id: "personal",
        provider: "github",
        host: "github.com",
        userId: 1,
        login: "personal",
        name: "Personal",
        avatar: "",
        note: "",
        color: "#1b6c80",
        status: "connected",
        sessionOnly: false,
        syncedAt: "",
      },
    ],
    profiles: [
      {
        id: "profile",
        accountId: "personal",
        name: "Chosen Name",
        email: "chosen@example.com", // taste-skill-ignore: reserved test-only address, never rendered by the product
      },
    ],
    checkouts: [
      {
        id: "checkout",
        name: "local-project",
        path: "D:/Projects/local-project",
        repositoryId: "",
        favorite: false,
        lastOpened: "",
        remotes: [
          { name: "origin", url: "https://github.com/org/project.git" },
        ],
      },
    ],
    bindings: [
      {
        id: "binding",
        checkoutId: "checkout",
        remote: "origin",
        accountId: "personal",
        profileId: "profile",
      },
    ],
  };
}

beforeAll(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
beforeEach(() => {
  useUI.getState().set({
    view: "repositories",
    scope: "all",
    selected: "",
    query: "",
    tasksOpen: false,
    localTasks: [],
    toastTaskId: "",
    toastRevision: 0,
    menuOpen: false,
    unreadTaskIds: [],
    commitDrafts: {},
    commitSubmissions: {},
  });
  mocks.refresh.length = 0;
  mocks.api.mockReset();
  mocks.api.mockImplementation(async (name: string) => {
    if (name === "AccountEmails")
      return [{ email: "chosen@example.com", verified: true, primary: true }]; // taste-skill-ignore: mocked test-only API response
    if (name === "GitStatus")
      return {
        branch: "main",
        upstream: "",
        ahead: 0,
        behind: 0,
        files: [],
        remotes: [
          {
            name: "origin",
            url: "https://github.com/org/project.git",
            pushUrl: "https://github.com/org/project.git",
          },
        ],
        detached: false,
      };
    return undefined;
  });
});
afterEach(() => {
  cleanup();
  for (const client of clients) client.clear();
  clients.length = 0;
});

describe("identity maintenance", () => {
  it("connects an explicitly selected CLI account and syncs it after successful verification", async () => {
    const user = userEvent.setup();
    const state = fixture();
    mocks.api.mockImplementation(async (name: string) => name === "GitHubCLIAccounts" ? [{ login: "personal", active: false, state: "success" }, { login: "work", active: true, state: "success" }] : "cli-task");
    const view = mount(<AccountsView st={state} execute={execute} />);
    await user.click(screen.getByRole("button", { name: "通过 GitHub CLI 登录" }));
    const dialog = screen.getByRole("dialog", { name: "通过官方 GitHub CLI 连接账号" });
    const row = (await within(dialog).findByText("personal", { selector: "strong" })).closest(".profile-row") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "连接此账号" }));
    expect(mocks.api).toHaveBeenCalledWith("ConnectGitHubCLI", "personal", "", false);
    const updated = { ...state, tasks: [{ id: "cli-task", kind: "authorize", target: "personal", state: "succeeded" } as Task] };
    view.rerender(<QueryClientProvider client={clients[0]}><AccountsView st={updated} execute={execute} /></QueryClientProvider>);
    await user.click(within(screen.getByRole("dialog", { name: "通过官方 GitHub CLI 连接账号" })).getByRole("button", { name: "同步仓库" }));
    expect(mocks.api).toHaveBeenCalledWith("SyncRepositories", "personal");
    expect(mocks.api.mock.calls.some(([name]) => name === "StartAuthorization")).toBe(false);
  });

  it("keeps CLI browser login tied to the account being replaced", async () => {
    const user = userEvent.setup();
    mocks.api.mockImplementation(async (name: string) => name === "GitHubCLIAccounts" ? [] : "cli-task");
    mount(<AccountsView st={fixture()} execute={execute} />);
    await user.click(screen.getByRole("button", { name: "改用 GitHub CLI" }));
    await user.click(screen.getByRole("button", { name: "在浏览器登录 personal" }));
    expect(mocks.api).toHaveBeenCalledWith("ConnectGitHubCLI", "", "personal", true);
  });

  it("connects a token account without OAuth configuration and clears the entered secret", async () => {
    const user = userEvent.setup();
    const state = fixture();
    state.githubAuthConfigured = false;
    mocks.api.mockResolvedValue("token-task");
    mount(<AccountsView st={state} execute={execute} />);
    await user.click(screen.getByRole("button", { name: "使用 Token 添加账号" }));
    const input = screen.getByLabelText("Personal Access Token") as HTMLInputElement;
    expect(input.type).toBe("password");
    await user.type(input, "test-personal-pat");
    await user.click(screen.getByRole("checkbox", { name: "仅本次会话保存" }));
    await user.click(screen.getByRole("button", { name: "验证并保存" }));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("ConnectToken", "test-personal-pat", true, ""));
    expect(input.value).toBe("");
    expect(screen.getByRole("status").textContent).toContain("正在验证账号");
  });

  it("replaces the selected account token without invoking OAuth", async () => {
    const user = userEvent.setup();
    mocks.api.mockResolvedValue("token-task");
    const state = fixture();
    state.accounts[0].authentication = "pat";
    mount(<AccountsView st={state} execute={execute} />);
    expect(screen.queryByRole("button", { name: "重新授权" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "更新 Token" }));
    expect(screen.getByText(/Token 必须属于 personal/)).toBeTruthy();
    await user.type(screen.getByLabelText("Personal Access Token"), "test-replacement-pat");
    await user.click(screen.getByRole("button", { name: "验证并保存" }));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("ConnectToken", "test-replacement-pat", false, "personal"));
    expect(mocks.api.mock.calls.some(([name]) => name === "StartAuthorization")).toBe(false);
  });

  it("lets a connected account repair organization authorization and sync that account", async () => {
    const user = userEvent.setup();
    mocks.api.mockImplementation(async (name: string) => {
      if (name === "StartAuthorization") return { taskId: "reauth", userCode: "TEST-CODE", verificationUri: "https://github.com/login/device", expiresIn: 600 };
      return undefined;
    });
    mount(<AccountsView st={fixture()} execute={execute} />);
    await user.click(screen.getByRole("link", { name: "组织访问授权" }));
    expect(mocks.api).toHaveBeenCalledWith("OpenGitHubPage", "authorizations");
    await user.click(screen.getByRole("button", { name: "同步仓库" }));
    expect(mocks.api).toHaveBeenCalledWith("SyncRepositories", "personal");
    await user.click(screen.getByRole("button", { name: "重新授权" }));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("StartAuthorization", false, "personal"));
  });

  it("edits the chosen profile ID only after explicit confirmation", async () => {
    const user = userEvent.setup();
    mount(<AccountsView st={fixture()} execute={execute} />);
    await user.click(screen.getByRole("button", { name: "编辑" }));
    const dialog = screen.getByRole("dialog", {
      name: "确认 personal 的提交身份",
    });
    const name = within(dialog).getByRole("textbox", { name: "提交姓名" });
    expect((name as HTMLInputElement).value).toBe("Chosen Name");
    await user.clear(name);
    await user.type(name, "Updated Name");
    const save = within(dialog).getByRole("button", {
      name: "保存身份",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await user.click(save);
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("SaveProfile", {
        id: "profile",
        accountId: "personal",
        name: "Updated Name",
        email: "chosen@example.com", // taste-skill-ignore: assertion for the test-only profile above
      }),
    );
  });
  it("does not offer deletion of the account's only identity", async () => {
    const user = userEvent.setup();
    mount(<AccountsView st={fixture()} execute={execute} />);
    await user.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.queryByRole("button", { name: /删除身份/ })).toBeNull();
    expect(
      mocks.api.mock.calls.some(([name]) => name === "DeleteProfile"),
    ).toBe(false);
  });
  it("keeps one identity even when no checkout uses it", async () => {
    const state = fixture();
    state.bindings = [];
    const user = userEvent.setup();
    mount(<AccountsView st={state} execute={execute} />);
    await user.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.queryByRole("button", { name: "删除身份" })).toBeNull();
    expect(
      mocks.api.mock.calls.some(([name]) => name === "RemoveAccount"),
    ).toBe(false);
  });
});

function mountRepository(
  state: State,
  gitStatus: (id: string) => unknown = (id) => ({
    branch: "main", upstream: "", ahead: 0, behind: 0, detached: false,
    files: [], remotes: state.checkouts.find((checkout) => checkout.id === id)?.remotes || [],
  }),
  extra: (method: string, ...args: string[]) => unknown = () => undefined,
) {
  mocks.api.mockImplementation(async (method: string, ...args: string[]) => {
    if (method === "Snapshot") return structuredClone(state);
    if (method === "GitVersion") return "git version 2.49.0";
    if (method === "GitStatus") return gitStatus(args[0]);
    if (method === "WorkingRevision") return "revision";
    return extra(method, ...args);
  });
  useUI.getState().set({ selected: state.repositories[0]?.id || state.checkouts[0].id });
  return mount(<App />);
}

async function openRepositorySettings(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "仓库" }));
  await user.click(await screen.findByRole("button", { name: "仓库设置…" }));
  return screen.findByRole("dialog", { name: "仓库设置" });
}

describe("local checkout maintenance", () => {
  it("requires a named confirmation before forgetting a checkout", async () => {
    const user = userEvent.setup();
    const state = fixture();
    mountRepository(state, undefined, (method) => {
      if (method === "ForgetCheckout") state.checkouts = [];
    });
    const settings = await openRepositorySettings(user);
    await user.click(within(settings).getByRole("button", { name: "将此副本移出管理…" }));
    const dialog = screen.getByRole("dialog", {
      name: "将此本地副本移出管理？",
    });
    expect(
      within(dialog).getByText(/磁盘文件和 Git 历史会保留/),
    ).toBeTruthy();
    expect(
      mocks.api.mock.calls.some(([name]) => name === "ForgetCheckout"),
    ).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "移出管理" }));
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("ForgetCheckout", "checkout"),
    );
    await screen.findByRole("heading", { name: "选择仓库" });
  });
  it("cancel leaves the checkout managed", async () => {
    const user = userEvent.setup();
    mountRepository(fixture());
    const settings = await openRepositorySettings(user);
    await user.click(within(settings).getByRole("button", { name: "将此副本移出管理…" }));
    const dialog = screen.getByRole("dialog", {
      name: "将此本地副本移出管理？",
    });
    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      mocks.api.mock.calls.some(([name]) => name === "ForgetCheckout"),
    ).toBe(false);
  });
  it("directory picker errors are shown without an unhandled rejection", async () => {
    mocks.api.mockRejectedValueOnce(new Error("目录选择失败"));
    const user = userEvent.setup();
    mount(<DirectoryField value="" onChange={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "选择目录" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "目录选择失败",
    );
  });
});

describe("repository tools", () => {
  it("saves a custom default command-line program from settings", async () => {
    const state = fixture();
    mocks.api.mockImplementation(async (name: string) =>
      name === "Snapshot" ? state : undefined,
    );
    const user = userEvent.setup();
    mount(<SettingsView st={state} execute={execute} />);
    const select = screen.getByLabelText(
      /默认命令行程序/,
    ) as HTMLSelectElement;
    expect(select.value).toBe("");
    await user.selectOptions(select, "__custom");
    await user.type(
      screen.getByLabelText(/命令行程序路径/),
      "/usr/local/bin/my-terminal",
    );
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith(
        "SaveSettings",
        expect.objectContaining({ terminalPath: "/usr/local/bin/my-terminal" }),
      ),
    );
  });
  it("opens the selected repository in the configured command line", async () => {
    const state = fixture();
    mocks.api.mockImplementation(async (name: string) => {
      if (name === "Snapshot") return state;
      if (name === "GitVersion") return "git version 2.49.0";
      if (name === "GitStatus")
        return {
          branch: "main",
          upstream: "",
          ahead: 0,
          behind: 0,
          detached: false,
          files: [],
          remotes: [
            {
              name: "origin",
              url: "https://github.com/org/project.git",
              pushUrl: "https://github.com/org/project.git",
            },
          ],
        };
      if (name === "CheckoutHealth")
        return { state: "ok", message: "仓库可正常读取" };
      return undefined;
    });
    const user = userEvent.setup();
    mount(<App />);
    await user.click(await screen.findByRole("button", { name: /当前仓库/ }));
    await user.click(
      await screen.findByRole("button", { name: /D:\/Projects\/local-project/ }),
    );
    await user.click(screen.getByRole("button", { name: "仓库" }));
    await user.click(screen.getByRole("button", { name: "用命令行打开" }));
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith(
        "OpenCheckout",
        "checkout",
        "terminal",
      ),
    );
  });
  it("warns when .git metadata is damaged and can forget the checkout without deleting files", async () => {
    const state = fixture();
    mocks.api.mockImplementation(async (name: string) => {
      if (name === "Snapshot") return state;
      if (name === "GitVersion") return "git version 2.49.0";
      if (name === "GitStatus")
        throw new Error("NOT_REPOSITORY: 该目录不是有效的 Git 仓库");
      if (name === "CheckoutHealth")
        return {
          state: "corrupted",
          message: "Git 无法读取 .git 元数据，仓库可能已损坏。",
        };
      return undefined;
    });
    const user = userEvent.setup();
    mount(<App />);
    await user.click(await screen.findByRole("button", { name: /当前仓库/ }));
    await user.click(
      await screen.findByRole("button", { name: /D:\/Projects\/local-project/ }),
    );
    expect(await screen.findByText("仓库元数据可能已损坏")).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: /移出损坏的仓库/ }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "将此本地副本移出管理？",
    });
    expect(
      within(dialog).getByText(/磁盘文件和 Git 历史会保留/),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "移出管理" }));
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("ForgetCheckout", "checkout"),
    );
  });
});

describe("authorization recovery", () => {
  const auth = {
    taskId: "failed-auth",
    userCode: "TEST-CODE",
    verificationUri: "https://github.com/login/device",
    expiresIn: 600,
  };
  function recoveryState() {
    const state = fixture();
    state.tasks = [
      {
        id: auth.taskId,
        kind: "authorize",
        target: "",
        state: "failed",
        progress: "",
        errorCode: "VAULT_UNAVAILABLE",
        error: "系统凭据库暂不可用",
        startedAt: "2026-10-29T00:00:00Z",
        finishedAt: "2026-10-29T00:00:01Z",
        canResumeAuthorization: true,
        authorizationRecoveryExpiresAt: "2026-10-29T00:10:01Z",
      },
    ];
    return state;
  }
  function mockAuth() {
    mocks.api.mockImplementation(async (name: string) => {
      if (name === "StartAuthorization") return auth;
      if (name === "RecoverAuthorization") return "recovered-auth";
      if (name === "AccountEmails") return [];
      return undefined;
    });
  }
  it("requires an explicit session-only choice and reuses browser authorization", async () => {
    mockAuth();
    const user = userEvent.setup();
    mount(<AccountsView st={recoveryState()} execute={execute} />);
    await user.click(screen.getByRole("button", { name: "添加 GitHub 账号" }));
    const dialog = await screen.findByRole("dialog", {
      name: "确认 GitHub 授权",
    });
    expect(within(dialog).getByText("浏览器授权已完成")).toBeTruthy();
    expect(
      mocks.api.mock.calls.some(([name]) => name === "RecoverAuthorization"),
    ).toBe(false);
    await user.click(
      within(dialog).getByRole("button", { name: "仅本次会话保存" }),
    );
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith(
        "RecoverAuthorization",
        "failed-auth",
        true,
      ),
    );
    expect(
      mocks.api.mock.calls.filter(([name]) => name === "StartAuthorization"),
    ).toHaveLength(1);
  });
  it("can retry persistent saving without silently selecting session mode", async () => {
    mockAuth();
    const user = userEvent.setup();
    mount(<AccountsView st={recoveryState()} execute={execute} />);
    await user.click(screen.getByRole("button", { name: "添加 GitHub 账号" }));
    await user.click(
      await screen.findByRole("button", { name: "重新保存到系统凭据库" }),
    );
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith(
        "RecoverAuthorization",
        "failed-auth",
        false,
      ),
    );
  });
  it("discard explicitly cancels the retained authorization", async () => {
    mockAuth();
    const user = userEvent.setup();
    mount(<AccountsView st={recoveryState()} execute={execute} />);
    await user.click(screen.getByRole("button", { name: "添加 GitHub 账号" }));
    await user.click(
      await screen.findByRole("button", { name: "取消并丢弃本次授权" }),
    );
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("CancelTask", "failed-auth"),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("shows deferred cleanup and exposes a retry without changing accounts", async () => {
    const state = fixture();
    state.pendingCredentialCleanupCount = 2;
    const user = userEvent.setup();
    mount(<AccountsView st={state} execute={execute} />);
    expect(screen.getByRole("status").textContent).toContain("2 项旧凭据");
    await user.click(screen.getByRole("button", { name: "重试清理旧凭据" }));
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("RetryCredentialCleanup"),
    );
    expect(
      mocks.api.mock.calls.some(([name]) => name === "RemoveAccount"),
    ).toBe(false);
  });
  it("uses the successfully authorized account when opening identity confirmation", async () => {
    mockAuth();
    const state = recoveryState();
    state.accounts.push({
      ...state.accounts[0],
      id: "work",
      login: "work",
      name: "Work Name",
      userId: 2,
    });
    state.tasks[0] = {
      ...state.tasks[0],
      state: "succeeded",
      target: "work",
      canResumeAuthorization: false,
    };
    const user = userEvent.setup();
    mount(<AccountsView st={state} execute={execute} />);
    await user.click(screen.getByRole("button", { name: "添加 GitHub 账号" }));
    await user.click(
      await screen.findByRole("button", { name: "设置提交身份" }),
    );
    const dialog = screen.getByRole("dialog", { name: "确认 work 的提交身份" });
    expect(
      (
        within(dialog).getByRole("textbox", {
          name: "提交姓名",
        }) as HTMLInputElement
      ).value,
    ).toBe("Work Name");
  });
  it("does not keep showing expired device codes as an actionable login", async () => {
    mockAuth();
    const state = recoveryState();
    state.tasks[0].canResumeAuthorization = false;
    const user = userEvent.setup();
    mount(<AccountsView st={state} execute={execute} />);
    await user.click(screen.getByRole("button", { name: "添加 GitHub 账号" }));
    expect(
      await screen.findByRole("button", { name: "重新打开浏览器授权" }),
    ).toBeTruthy();
    expect(screen.queryByText(auth.userCode)).toBeNull();
  });
});
describe("multiple local copies", () => {
  function multiState() {
    const state = fixture();
    state.repositories = [
      {
        id: "shared",
        owner: "org",
        name: "project",
        description: "",
        cloneUrl: "https://github.com/org/project.git",
        url: "https://github.com/org/project",
        private: true,
        language: "Go",
        updatedAt: "",
        favorite: false,
      },
    ];
    state.checkouts[0].repositoryId = "shared";
    state.checkouts.push({
      ...state.checkouts[0],
      id: "work-copy",
      path: "D:/Work/project",
      name: "work-project",
    });
    state.bindings.push({
      ...state.bindings[0],
      id: "work-binding",
      checkoutId: "work-copy",
    });
    return state;
  }
  it("links a synced repository and keeps the same local copy after removal", async () => {
    const state = multiState();
    const user = userEvent.setup();
    const copy = state.checkouts[0];
    copy.remotes = [];
    mountRepository(state, undefined, (method, _id, op, name, _old, url) => {
      if (method !== "ChangeRemote") return;
      copy.remotes = op === "remove" ? [] : [{ name, url }];
      copy.repositoryId = op === "remove" ? "" : "shared";
    });
    const setup = await screen.findByRole<HTMLButtonElement>("button", { name: /关联远程仓库/ });
    await waitFor(() => expect(setup.disabled).toBe(false));
    await user.click(setup);
    const settings = within(await screen.findByRole("dialog", { name: "仓库设置" }));
    await user.type(settings.getByLabelText("GitHub 仓库"), "proj");
    await user.click(settings.getByRole("button", { name: /org\/project/ }));
    await user.click(settings.getByRole("button", { name: "保存远端" }));
    const url = state.repositories[0].cloneUrl;
    await settings.findByDisplayValue(url);
    expect(mocks.api).toHaveBeenCalledWith("ChangeRemote", copy.id, "add", "origin", "", url);
    await user.click(settings.getByRole("button", { name: "移除" }));
    expect(mocks.api).not.toHaveBeenCalledWith("ChangeRemote", copy.id, "remove", "origin", url, "");
    await user.click(settings.getByRole("button", { name: "确认移除" }));
    await settings.findByLabelText("GitHub 仓库");
    expect(mocks.api).toHaveBeenCalledWith("ChangeRemote", copy.id, "remove", "origin", url, "");
    expect(settings.getByLabelText<HTMLSelectElement>("本地副本").value).toBe(copy.id);
  });
  it("keeps an edited address available for correction when Git rejects it", async () => {
    const user = userEvent.setup();
    mountRepository(multiState(), undefined, (method) => {
      if (method === "ChangeRemote") throw new Error("地址已变化");
    });
    const settings = within(await openRepositorySettings(user));
    await user.click(settings.getByRole("button", { name: "修改" }));
    const input = settings.getByLabelText("修改 origin 的地址");
    await user.clear(input);
    await user.type(input, "https://github.com/org/new");
    await user.click(settings.getByRole("button", { name: "保存远端" }));
    expect(await settings.findByText("地址已变化")).toBeTruthy();
    expect(settings.getByDisplayValue("https://github.com/org/new")).toBeTruthy();
  });
  it("explains missing cloud access while keeping the bound local copy available", async () => {
    const state = multiState();
    const user = userEvent.setup();
    mountRepository(state);
    await waitFor(() => expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /Fetch origin/ }).disabled,
    ).toBe(false));
    const settings = await openRepositorySettings(user);
    expect(within(settings).getByText(/最近的同步列表/)).toBeTruthy();
    expect(within(settings).getByLabelText<HTMLSelectElement>("本地副本").value).toBe("checkout");
  });
  it("does not silently switch identities when the selected remote disappears", async () => {
    const state = multiState();
    state.accounts.push({
      ...state.accounts[0],
      id: "work",
      login: "work",
      userId: 2,
    });
    state.profiles.push({
      id: "work-profile",
      accountId: "work",
      name: "Work Name",
      email: "work@example.test",
    });
    state.bindings.push({
      id: "upstream-binding",
      checkoutId: "checkout",
      remote: "upstream",
      accountId: "work",
      profileId: "work-profile",
    });
    const allRemotes = ["origin", "upstream"].map((name) => ({
      name,
      url: state.repositories[0].cloneUrl,
      pushUrl: state.repositories[0].cloneUrl,
    }));
    let remotes = allRemotes;
    const user = userEvent.setup();
    mountRepository(state, () => ({
      branch: "main", upstream: "", ahead: 0, behind: 0, detached: false,
      files: [], remotes,
    }));
    await waitFor(() => expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /Fetch origin/ }).disabled,
    ).toBe(false));
    remotes = allRemotes.filter((r) => r.name !== "origin");
    window.dispatchEvent(new Event("focus"));
    await screen.findByRole("button", { name: /请选择远端/ });
    expect(screen.queryByText("Work Name")).toBeNull();
    await user.click(screen.getByRole("button", { name: "更多远端操作" }));
    await user.selectOptions(screen.getByLabelText("选择 remote"), "upstream");
    expect(await screen.findByText("Work Name")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Fetch" }));
    expect(mocks.api).toHaveBeenCalledWith("GitNetwork", "checkout", "upstream", "fetch");
  });
  it("opens the copy and remote bound to the account being filtered", async () => {
    const state = multiState();
    state.accounts.push({
      ...state.accounts[0],
      id: "work",
      login: "work",
      name: "Work",
      userId: 2,
    });
    state.profiles.push({
      id: "work-profile",
      accountId: "work",
      name: "Work Name",
      email: "work@example.test",
    });
    state.bindings[1] = {
      ...state.bindings[1],
      accountId: "work",
      profileId: "work-profile",
      remote: "upstream",
    };
    const remotes = ["origin", "upstream"].map((name) => ({
      name,
      url: state.repositories[0].cloneUrl,
      pushUrl: state.repositories[0].cloneUrl,
    }));
    mocks.api.mockImplementation(async (name: string) =>
      name === "Snapshot"
        ? state
        : name === "GitVersion"
          ? "git version 2.49.0"
          : name === "GitStatus"
            ? {
                branch: "main",
                upstream: "",
                ahead: 0,
                behind: 0,
                detached: false,
                files: [],
                remotes,
              }
            : undefined,
    );
    useUI.getState().set({ scope: "account:work" });
    const user = userEvent.setup();
    mount(<App />);
    await user.click(await screen.findByRole("button", { name: /当前仓库/ }));
    const row = await screen.findByRole("button", {
      name: /D:\/Work\/project/,
    });
    await user.click(row);
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("GitStatus", "work-copy"),
    );
    expect(screen.getByRole("button", { name: /Fetch upstream/ })).toBeTruthy();
    expect(screen.getByText("Work Name")).toBeTruthy();
    expect(
      mocks.api.mock.calls.some(
        ([name]) => name === "BindRepository" || name === "GitNetwork",
      ),
    ).toBe(false);
  });
  it("offers account management for expired authorization without blocking local changes", async () => {
    const state = multiState();
    state.accounts[0].status = "auth_required";
    const user = userEvent.setup();
    mountRepository(state);
    expect(await screen.findByText("需要重新授权")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "更多远端操作" }));
    for (const name of ["Fetch", "Pull", "Push"]) {
      expect(screen.getByRole<HTMLButtonElement>("button", { name }).disabled).toBe(true);
    }
    expect(screen.getByRole<HTMLButtonElement>("tab", { name: "变更" }).disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: "管理账号授权" }));
    expect(screen.getByRole("dialog", { name: "账号与身份" })).toBeTruthy();
  });
  it("shows each side of a partial stage and refreshes the visible diff on focus", async () => {
    const state = multiState();
    const user = userEvent.setup();
    mountRepository(state, () => ({
      branch: "main", upstream: "", ahead: 0, behind: 0, detached: false,
      remotes: state.checkouts[0].remotes,
      files: [{ path: "partial.txt", index: "M", worktree: "M" }],
    }), (method, _id, path) => {
      if (method === "GitDiff") return "test changes";
      if (method === "InspectWorkingFile") return { path, previewKind: "text", editable: true };
    });
    const checkbox = await screen.findByRole<HTMLInputElement>("checkbox", {name:"暂存剩余修改 partial.txt"});
    expect(checkbox.indeterminate).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>("将全部变更加入提交").indeterminate).toBe(true);
    await user.click(screen.getByText("partial.txt"));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("GitDiff", "checkout", "partial.txt", false));
    await user.click(screen.getByRole("button", {name:"已暂存"}));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("GitDiff", "checkout", "partial.txt", true));
    mocks.api.mockClear();
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("GitDiff", "checkout", "partial.txt", true));
    expect(mocks.api.mock.calls.some(([name])=>name==="StageFile")).toBe(false);
  });
  it("previews untracked files directly", async () => {
    const state = multiState();
    const user = userEvent.setup();
    mountRepository(state, () => ({
      branch: "main", upstream: "", ahead: 0, behind: 0, detached: false,
      remotes: state.checkouts[0].remotes,
      files: [{ path: "new.txt", index: "?", worktree: "?" }],
    }), (method, _id, path) => {
      if (method === "GitFileContent") return "preview";
      if (method === "InspectWorkingFile") return { path, previewKind: "text", editable: true };
    });
    await user.click(await screen.findByText("new.txt"));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("GitFileContent","checkout","new.txt"));
    expect(mocks.api.mock.calls.some(([name])=>name==="StageFile"||name==="GitDiff")).toBe(false);
  });
  it("requires a fresh fetch after reopening a checkout with a changed remote", async () => {
    const state = multiState();
    state.checkouts[0].remotes[0].needsFetch = true;
    const user = userEvent.setup();
    mountRepository(state, () => ({
      branch: "main", upstream: "origin/main", ahead: 2, behind: 0, detached: false,
      remotes: state.checkouts[0].remotes, files: [],
    }));
    await screen.findByText("地址已变更，请先 Fetch");
    await user.click(screen.getByRole("button", {name:"更多远端操作"}));
    for (const name of ["Pull","Push"]) expect(screen.getByRole<HTMLButtonElement>("button",{name}).disabled).toBe(true);
    await user.click(screen.getByRole("button",{name:"Fetch"}));
    expect(mocks.api).toHaveBeenCalledWith("GitNetwork","checkout","origin","fetch");
  });
  it("isolates selected diffs and preserves separate commit drafts when switching copies", async () => {
    const state = multiState();
    const user = userEvent.setup();
    mountRepository(state, (id) => ({
      branch: "main", upstream: "", ahead: 0, behind: 0, detached: false,
      remotes: state.checkouts[0].remotes,
      files: [{ path: id === "checkout" ? "personal.txt" : "work.txt", index: "M", worktree: " " }],
    }), (method, _id, path) => {
      if (method === "GitDiff") return "test file changes";
      if (method === "InspectWorkingFile") return { path, previewKind: "text", editable: true };
      return undefined;
    });
    await user.click(await screen.findByText("personal.txt", { exact: true }));
    await user.type(screen.getByLabelText("提交摘要"), "personal draft");
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith(
      "GitDiff", "checkout", "personal.txt", true,
    ));
    let settings = await openRepositorySettings(user);
    await user.selectOptions(within(settings).getByLabelText("本地副本"), "work-copy");
    await user.click(within(settings).getByRole("button", { name: "关闭" }));
    await screen.findByText("work.txt", { exact: true });
    expect(screen.getByLabelText<HTMLInputElement>("提交摘要").value).toBe("");
    expect(screen.queryByText("personal.txt", { exact: true })).toBeNull();
    expect(mocks.api).not.toHaveBeenCalledWith("GitDiff", "work-copy", "personal.txt", true);
    await user.type(screen.getByLabelText("提交摘要"), "work draft");
    settings = await openRepositorySettings(user);
    await user.selectOptions(within(settings).getByLabelText("本地副本"), "checkout");
    await user.click(within(settings).getByRole("button", { name: "关闭" }));
    expect(screen.getByLabelText<HTMLInputElement>("提交摘要").value).toBe("personal draft");
    expect(useUI.getState().commitDrafts["work-copy"]).toBe("work draft");
  });
  it("keeps the editor draft on a refused copy switch or a stale save", async () => {
    const state = multiState();
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      mountRepository(state, (id) => ({
        branch: "main", upstream: "", ahead: 0, behind: 0, detached: false,
        remotes: state.checkouts[0].remotes,
        files: [{ path: id === "checkout" ? "personal.txt" : "work.txt", index: " ", worktree: "M" }],
      }), (method) => {
        if (method === "InspectWorkingFile") return { path: "personal.txt", previewKind: "text", editable: true };
        if (method === "ReadWorkingDocument") return { content: "original", version: "original-version" };
        if (method === "SaveWorkingDocument") throw new Error("磁盘文件已修改");
        return "";
      });
      await user.click(await screen.findByText("personal.txt", { exact: true }));
      await user.click(await screen.findByRole("button", { name: "在应用中编辑文件" }));
      const editor = await screen.findByLabelText<HTMLTextAreaElement>("编辑 personal.txt");
      await user.type(editor, " draft", { initialSelectionStart: editor.value.length, initialSelectionEnd: editor.value.length });
      await user.click(screen.getByRole("button", { name: "保存" }));
      expect(await screen.findByText("磁盘文件已修改")).toBeTruthy();
      expect(mocks.api).toHaveBeenCalledWith(
        "SaveWorkingDocument", "checkout", "personal.txt", "original draft", "original-version",
      );
      const settings = await openRepositorySettings(user);
      const select = within(settings).getByLabelText<HTMLSelectElement>("本地副本");
      await user.selectOptions(select, "work-copy");
      expect(confirm).toHaveBeenCalledOnce();
      expect(select.value).toBe("checkout");
      expect(editor.value).toBe("original draft");
      confirm.mockReturnValue(true);
      await user.selectOptions(select, "work-copy");
      await user.click(within(settings).getByRole("button", { name: "关闭" }));
      await screen.findByText("work.txt", { exact: true });
    } finally {
      confirm.mockRestore();
    }
  });
  it("opens the exact local copy from a failed task and clears obstructing filters", async () => {
    const state = multiState();
    state.tasks = [
      {
        id: "failed-push",
        kind: "push",
        target: "work-copy",
        state: "failed",
        progress: "",
        errorCode: "AUTH_REQUIRED",
        error: "授权失效",
        startedAt: new Date().toISOString(),
        finishedAt: "",
      },
    ];
    mocks.api.mockImplementation(async (name: string) =>
      name === "Snapshot"
        ? state
        : name === "GitVersion"
          ? "git version 2.49.0"
          : name === "GitStatus"
            ? {
                branch: "main",
                upstream: "",
                ahead: 0,
                behind: 0,
                detached: false,
                files: [],
                remotes: [],
              }
            : undefined,
    );
    useUI
      .getState()
      .set({ tasksOpen: true, scope: "favorite", query: "unmatched filter" });
    const user = userEvent.setup();
    mount(<App />);
    await user.click(
      await screen.findByRole("button", { name: "查看本地副本" }),
    );
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("GitStatus", "work-copy"),
    );
    expect(screen.getByText("D:/Work/project")).toBeTruthy();
    expect(useUI.getState().scope).toBe("all");
    expect(useUI.getState().query).toBe("");
    expect(
      screen.queryByRole("complementary", { name: "任务中心" }),
    ).toBeNull();
    expect(
      mocks.api.mock.calls.some(
        ([name]) => name === "GitNetwork" || name === "CommitChanges",
      ),
    ).toBe(false);
  });
});
describe("clone retry confirmation", () => {
  function cloneState() {
    const state = fixture();
    state.checkouts = [];
    state.bindings = [];
    state.accounts.push({
      ...state.accounts[0],
      id: "work",
      login: "work",
      userId: 2,
    });
    state.profiles.push({
      id: "work-profile",
      accountId: "work",
      name: "Work Name",
      email: "work@example.test",
    });
    state.repositories = [
      {
        id: "remote",
        owner: "org",
        name: "project",
        description: "",
        cloneUrl: "https://github.com/org/project.git",
        url: "https://github.com/org/project",
        private: true,
        language: "Go",
        updatedAt: "",
        favorite: false,
      },
    ];
    state.access = state.accounts.map((a) => ({
      id: a.id,
      accountId: a.id,
      repositoryId: "remote",
      push: true,
      syncedAt: "",
    }));
    return state;
  }
  const request = {
    accountId: "work",
    profileId: "work-profile",
    destination: "D:\\工作目录\\chosen checkout",
  };
  it("prefers the filtered account for a new clone without replacing retry context", () => {
    const state = cloneState();
    mount(
      <CloneForm
        repository={state.repositories[0]}
        st={state}
        execute={execute}
        onDone={vi.fn()}
        preferredAccountID="work"
      />,
    );
    expect((screen.getByLabelText("访问账号") as HTMLSelectElement).value).toBe(
      "work",
    );
    expect(screen.getByText(/提交信息：Work Name/)).toBeTruthy();
  });
  it("requires an explicit account choice if the filtered account has no cloud access record", () => {
    const state = cloneState();
    state.access = state.access.filter((a) => a.accountId !== "work");
    mount(
      <CloneForm
        repository={state.repositories[0]}
        st={state}
        execute={execute}
        onDone={vi.fn()}
        preferredAccountID="work"
      />,
    );
    expect((screen.getByLabelText("访问账号") as HTMLSelectElement).value).toBe(
      "",
    );
    expect(
      (screen.getByRole("button", { name: "开始克隆" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByText(/当前筛选的账号尚无此仓库的访问记录/)).toBeTruthy();
  });
  it("restores the second account and the exact chosen destination for confirmation", async () => {
    const state = cloneState();
    const user = userEvent.setup();
    mount(
      <CloneForm
        repository={state.repositories[0]}
        st={state}
        execute={execute}
        onDone={vi.fn()}
        initial={request}
      />,
    );
    expect((screen.getByLabelText("访问账号") as HTMLSelectElement).value).toBe(
      "work",
    );
    expect(screen.getByText(/提交信息：Work Name/)).toBeTruthy();
    expect(
      (screen.getByLabelText("克隆父目录") as HTMLInputElement).value,
    ).toBe("D:\\工作目录");
    expect(
      (screen.getByLabelText("新建目录名称") as HTMLInputElement).value,
    ).toBe("chosen checkout");
    expect(mocks.api).not.toHaveBeenCalledWith(
      "CloneRepository",
      expect.anything(),
    );
    await user.click(screen.getByRole("button", { name: "开始克隆" }));
    expect(mocks.api).toHaveBeenCalledWith(
      "CloneRepository",
      "remote",
      "work",
      "work-profile",
      "D:\\工作目录/chosen checkout",
    );
  });
  it("uses the account's current identity when a previous profile was removed", async () => {
    const state = cloneState();
    state.profiles = state.profiles.filter((p) => p.id !== "work-profile");
    state.profiles.push({
      id: "replacement",
      accountId: "work",
      name: "Other",
      email: "other@example.test",
    });
    mount(
      <CloneForm
        repository={state.repositories[0]}
        st={state}
        execute={execute}
        onDone={vi.fn()}
        initial={request}
      />,
    );
    expect(screen.getByText(/提交信息：Other/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "开始克隆" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });
  it("does not switch to the first account when the original account was removed", () => {
    const state = cloneState();
    state.accounts = state.accounts.filter((a) => a.id !== "work");
    mount(
      <CloneForm
        repository={state.repositories[0]}
        st={state}
        execute={execute}
        onDone={vi.fn()}
        initial={request}
      />,
    );
    expect((screen.getByLabelText("访问账号") as HTMLSelectElement).value).toBe(
      "",
    );
    expect(
      (screen.getByRole("button", { name: "开始克隆" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
  it("passes persisted task context through the task center into the clone dialog", async () => {
    const state = cloneState();
    state.tasks = [
      {
        id: "failed-clone",
        kind: "clone",
        target: "remote",
        state: "failed",
        progress: "",
        errorCode: "AUTH_REQUIRED",
        error: "需重新授权",
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        cloneRequest: request,
      },
    ];
    mocks.api.mockImplementation(async (name: string) =>
      name === "Snapshot"
        ? state
        : name === "GitVersion"
          ? "git version 2.49.0"
          : undefined,
    );
    useUI.getState().set({ tasksOpen: true });
    const user = userEvent.setup();
    mount(<App />);
    await user.click(await screen.findByRole("button", { name: "重试" }));
    const dialog = screen.getByRole("dialog", { name: "克隆仓库" });
    expect(
      (within(dialog).getByLabelText("访问账号") as HTMLSelectElement).value,
    ).toBe("work");
    expect(
      (within(dialog).getByLabelText("新建目录名称") as HTMLInputElement).value,
    ).toBe("chosen checkout");
  });
});

describe("desktop staging feedback", () => {
  it("checks a file immediately while the Git write is pending", async () => {
    const state = fixture();
    const files = ["one.txt", "two.txt"].map((path) => ({ path, originalPath: "", index: " ", worktree: "M" }));
    let finish = () => {};
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    mocks.api.mockImplementation(async (name: string) => {
      if (name === "Snapshot") return state;
      if (name === "GitVersion") return "git version 2.49.0";
      if (name === "GitStatus") return { branch: "main", upstream: "", ahead: 0, behind: 0, detached: false, files, remotes: [{ name: "origin", url: "https://github.com/org/project.git", pushUrl: "" }] };
      if (name === "StageFile") { await gate; files[0].index = "M"; files[0].worktree = " "; }
      return undefined;
    });
    const user = userEvent.setup();
    mount(<App />);
    await user.click(await screen.findByRole("button", { name: /当前仓库/ }));
    await user.click(await screen.findByRole("button", { name: /D:\/Projects\/local-project/ }));
    const first = await screen.findByRole("checkbox", { name: "暂存 one.txt" });
    await user.click(first);
    expect(mocks.api).toHaveBeenCalledWith("StageFile", "checkout", "one.txt", true);
    expect((screen.getByRole("checkbox", { name: "取消暂存 one.txt" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "暂存 two.txt" }) as HTMLInputElement).disabled).toBe(false);
    finish();
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "取消暂存 one.txt" }) as HTMLInputElement).disabled).toBe(false));
  });
  it("stages all files in one request and updates the checkboxes before it finishes", async () => {
    const state = fixture();
    const files = ["one.txt", "two.txt"].map((path) => ({ path, originalPath: "", index: " ", worktree: "M" }));
    let finish = () => {};
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    mocks.api.mockImplementation(async (name: string) => {
      if (name === "Snapshot") return state;
      if (name === "GitVersion") return "git version 2.49.0";
      if (name === "GitStatus") return { branch: "main", upstream: "", ahead: 0, behind: 0, detached: false, files, remotes: [{ name: "origin", url: "https://github.com/org/project.git", pushUrl: "" }] };
      if (name === "StageFiles") { await gate; for (const f of files) { f.index = "M"; f.worktree = " "; } }
      return undefined;
    });
    const user = userEvent.setup();
    mount(<App />);
    await user.click(await screen.findByRole("button", { name: /当前仓库/ }));
    await user.click(await screen.findByRole("button", { name: /D:\/Projects\/local-project/ }));
    await user.click(await screen.findByRole("checkbox", { name: "将全部变更加入提交" }));
    expect(mocks.api).toHaveBeenCalledWith("StageFiles", "checkout", ["one.txt", "two.txt"], true);
    expect((screen.getByRole("checkbox", { name: "取消暂存 one.txt" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "取消暂存 two.txt" }) as HTMLInputElement).checked).toBe(true);
    finish();
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "将全部变更加入提交" }) as HTMLInputElement).disabled).toBe(false));
  });
});
describe("first launch", () => {
  it("shows scan partial results and retries the same directory without hiding imported copies", async () => {
    const state = fixture();
    state.tasks = [
      {
        id: "scan",
        kind: "scan",
        target: "D:/Work",
        state: "failed",
        progress: "",
        errorCode: "SCAN_PARTIAL",
        error: "部分目录无法导入",
        startedAt: new Date().toISOString(),
        finishedAt: "",
        scanSummary: {
          imported: 2,
          skipped: 1,
          issues: [{ path: "bad-git", code: "NOT_REPOSITORY" }],
        },
      },
    ];
    mocks.api.mockImplementation(async (name: string) =>
      name === "Snapshot"
        ? state
        : name === "GitVersion"
          ? "git version 2.49.0"
          : undefined,
    );
    useUI.getState().set({ tasksOpen: true });
    const user = userEvent.setup();
    mount(<App />);
    await user.click(await screen.findByText("扫描结果：导入/更新 2，跳过 1"));
    expect(screen.getByText(/bad-git · 不是有效的 Git 仓库/)).toBeTruthy();
    expect(screen.getByText(/已导入的记录已保留/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(mocks.api).toHaveBeenCalledWith("ScanDirectory", "D:/Work");
  });
  it("reports an incomplete application build without asking users to register OAuth apps", async () => {
    mocks.api.mockImplementation(async (name: string) =>
      name === "Snapshot"
        ? structuredClone(emptyState)
        : name === "GitVersion"
          ? "git version 2.49.0"
          : undefined,
    );
    const user = userEvent.setup();
    mount(<App />);
    await user.click(
      await screen.findByRole("button", {
        name: "添加 GitHub 账号",
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "账号与身份" });
    expect(
      within(dialog).getByText("此构建的 GitHub 浏览器登录暂不可用"),
    ).toBeTruthy();
    expect(screen.queryByLabelText("OAuth Client ID")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "配置 GitHub 授权" }),
    ).toBeNull();
  });
  it("reports an unusable Git environment instead of claiming readiness", async () => {
    mocks.api.mockImplementation(async (name: string) => {
      if (name === "Snapshot") return structuredClone(emptyState);
      if (name === "GitVersion") throw new Error("GIT_MISSING: 未找到 Git");
      return undefined;
    });
    mount(<App />);
    expect(await screen.findByText(/Git 不可用/)).toBeTruthy();
    expect(screen.queryByText("本地工作空间已就绪")).toBeNull();
    expect(
      screen.getByRole("button", { name: "设置" }),
    ).toBeTruthy();
  });
});
describe("task center notifications", () => {
  const task = (id: string, state: string, kind: string): Task => ({
    id,
    kind,
    target: "checkout",
    state,
    progress: "",
    errorCode: "",
    error: "",
    startedAt: new Date().toISOString(),
    finishedAt: state === "succeeded" ? new Date().toISOString() : "",
  });
  it("keeps the network toolbar in sync with the selected repository's tasks", async () => {
    const state = fixture();
    let finishRequest!: (taskId: string) => void;
    const request = new Promise<string>((resolve) => { finishRequest = resolve; });
    mocks.api.mockImplementation(async (name: string) => {
      if (name === "Snapshot") return structuredClone(state);
      if (name === "GitVersion") return "git version 2.49.0";
      if (name === "GitNetwork") return request;
      if (name === "GitStatus") return {
        branch: "main",
        upstream: "origin/main",
        ahead: 0,
        behind: 1,
        detached: false,
        files: [],
        remotes: state.checkouts[0].remotes,
      };
      return null;
    });
    useUI.getState().set({ selected: "checkout" });
    const user = userEvent.setup();
    mount(<App />);
    const button = await screen.findByRole<HTMLButtonElement>("button", {
      name: /Pull origin.*状态更新/,
    });
    expect(button.querySelector(".network-spinner")).toBeNull();
    await user.click(button);
    expect(mocks.api).toHaveBeenCalledWith("GitNetwork", "checkout", "origin", "pull");
    await screen.findByText("正在启动 Pull…");
    expect(button.disabled).toBe(true);
    expect(button.querySelector(".network-spinner")).toBeTruthy();

    state.tasks = [task("pull", "queued", "pull")];
    finishRequest("pull");
    await screen.findByText("排队中 · Pull");
    expect(button.querySelector(".network-spinner")).toBeTruthy();

    state.tasks = [task("pull", "running", "pull")];
    mocks.refresh.forEach((refresh) => refresh());
    await screen.findByText("进行中 · Pull");

    state.tasks = [
      task("pull", "cancelled", "pull"),
      { ...task("other", "running", "fetch"), target: "other-checkout" },
      { ...task("sync", "running", "sync"), target: "personal" },
    ];
    mocks.refresh.forEach((refresh) => refresh());
    await screen.findByText("进行中 · 同步仓库");
    expect(button.disabled).toBe(false);

    state.tasks.pop();
    mocks.refresh.forEach((refresh) => refresh());
    await screen.findByRole("button", { name: /Pull origin.*状态更新/ });
    expect(button.querySelector(".network-spinner")).toBeNull();
  });

  it("keeps completed tasks visible and clears the unread badge on demand", async () => {
    const state = fixture();
    state.tasks = [task("done-push", "succeeded", "push")];
    mocks.api.mockImplementation(async (name: string) =>
      name === "Snapshot"
        ? structuredClone(state)
        : name === "GitVersion"
          ? "git version 2.49.0"
          : undefined,
    );
    const user = userEvent.setup();
    mount(<App />);
    await waitFor(() => expect(screen.queryByText("正在读取…")).toBeNull());
    const idle = screen.getByRole("button", { name: "任务中心" });
    expect(idle.querySelector(".task-badge")).toBeNull();

    state.tasks = [task("fresh-fetch", "running", "fetch"), ...state.tasks];
    mocks.refresh.forEach((refresh) => refresh());
    const unread = await screen.findByRole("button", {
      name: "任务中心，1 条未读，1 项进行中",
    });
    const badge = unread.querySelector(".task-badge") as HTMLElement;
    expect(badge.textContent).toBe("1");
    expect(badge.className).toBe("task-badge");
    expect(screen.queryByRole("complementary", { name: "任务中心" })).toBeNull();
    expect(screen.queryByRole("status", { name: "新消息通知" })).toBeNull();

    state.tasks[0] = {
      ...state.tasks[0],
      state: "failed",
      errorCode: "AUTH_REQUIRED",
      error: "授权失效",
    };
    mocks.refresh.forEach((refresh) => refresh());
    const failed = await screen.findByRole("button", {
      name: "任务中心，1 条未读，有任务失败",
    });
    expect(
      (failed.querySelector(".task-badge") as HTMLElement).className,
    ).toContain("failed");
    expect(screen.queryByRole("complementary", { name: "任务中心" })).toBeNull();
    expect(screen.getByRole("status", { name: "新消息通知" }).textContent).toContain("授权失效");

    await user.click(failed);
    const drawer = await screen.findByRole("complementary", {
      name: "任务中心",
    });
    expect(screen.queryByRole("status", { name: "新消息通知" })).toBeNull();
    expect(within(drawer).getByText("Push")).toBeTruthy();
    expect(within(drawer).getByText("Fetch")).toBeTruthy();
    expect(within(drawer).getAllByLabelText("未读")).toHaveLength(1);
    expect(
      within(drawer).queryByRole("button", { name: /已完成/ }),
    ).toBeNull();

    await user.click(within(drawer).getByRole("button", { name: "全部已读" }));
    expect(
      within(drawer).queryByRole("button", { name: "全部已读" }),
    ).toBeNull();
    expect(within(drawer).queryByLabelText("未读")).toBeNull();
    expect(screen.getByRole("button", { name: "任务中心" })).toBeTruthy();
    expect(within(drawer).getByText("Push")).toBeTruthy();
  });
});

it("bounds syntax highlighting and preserves the full editable text", () => {
  const text = Array.from({length: 5000}, (_, i) => "line " + i).join("\n");
  const props = {
    editing: "large.txt", editorText: text, editorLanguage: "plaintext" as const,
    editStats: {additions:0, deletions:0}, dirty: false, editorLoading: false,
    editorSaving: false, editorError: "", readOnly: false,
    setEditorText: vi.fn(), closeEditor: vi.fn(), saveEditor: vi.fn(),
  };
  const {container,rerender} = render(<DocumentEditor {...props} wordWrap={false} />);
  const visible = container.querySelectorAll(".editor-line");
  expect(visible.length).toBeGreaterThan(0);
  expect(visible.length).toBeLessThan(100);
  rerender(<DocumentEditor {...props} wordWrap />);
  expect(container.querySelectorAll(".editor-line")).toHaveLength(0);
  expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe(text);
});
