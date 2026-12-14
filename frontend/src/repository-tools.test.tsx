// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render, cleanup, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { Cloud } from "./cloud";
import { MergeDesk, blocks } from "./merge";
import { Submodules } from "./submodules";
import { emptyState, type Repository, type Account } from "./types";
const api = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ api, errorMessage: String }));
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  api.mockReset();
});
const mount = (child: ReactNode) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false, gcTime: 0 } },
        })
      }
    >
      {child}
    </QueryClientProvider>,
  );
const st = {
  ...emptyState,
  accounts: [{ id: "reader", login: "reader" } as Account],
  access: [
    {
      accountId: "reader",
      repositoryId: "repo",
      id: "1",
      push: false,
      syncedAt: "",
    },
  ],
};
it("browses a cloud directory, history, split patch and immutable older tree without cloning", async () => {
  const user = userEvent.setup();
  api.mockImplementation(
    async (name: string, _id: string, _a: string, sha: string) => {
      switch (name) {
        case "CloudBranches":
          return {
            default_branch: "dev",
            branches: [{ name: "dev", commit: { sha: "head" } }],
          };
        case "CloudTree":
          return {
            tree:
              sha === "head"
                ? [{ path: "src", sha: "sub", type: "tree" }]
                : [{ path: "code.ts", sha: "file", type: "blob", size: 20 }],
          };
        case "CloudFile":
          return { kind: "text", data: "Hello" };
        case "CloudHistory":
          return [
            {
              sha: "previous",
              commit: {
                message: "fix",
                author: { name: "A", date: "2026-01-01" },
              },
            },
          ];
        case "CloudCommitDetail":
          return {
            stats: { additions: 1, deletions: 0 },
            files: [
              {
                filename: "code.ts",
                patch: "@@ -0,0 +1 @@\n+Hello",
                additions: 1,
                deletions: 0,
              },
            ],
          };
      }
    },
  );
  mount(
    <Cloud
      st={st}
      repo={{ id: "repo", owner: "team", name: "name" } as Repository}
      initial="reader"
      clone={() => {
        throw Error();
      }}
    />,
  );
  await user.click(await screen.findByText("src"));
  const nav = screen.getByRole("navigation", { name: "仓库路径" });
  expect(within(nav).getByRole("button", { name: "src" }).getAttribute("aria-current")).toBe("location");
  await user.click(screen.getByRole("button", { name: "复制路径" }));
  expect(await navigator.clipboard.readText()).toBe("src");
  await user.click(await screen.findByText("code.ts"));
  expect(await screen.findByText("Hello")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "复制路径" }));
  expect(await navigator.clipboard.readText()).toBe("src/code.ts");
  await user.click(within(nav).getByRole("button", { name: "根目录" }));
  expect(screen.queryByText("code.ts")).toBeNull();
  expect(screen.queryByRole("button", { name: "复制路径" })).toBeNull();
  await user.click(screen.getByText("提交历史"));
  expect(await screen.findByText("+Hello")).toBeTruthy();
  await user.click(screen.getByText("双栏"));
  expect(screen.getByText("单栏")).toBeTruthy();
  await user.click(screen.getByText("浏览此版本"));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "CloudTree",
      "repo",
      "reader",
      "previous",
      true,
    ),
  );
  expect(api.mock.calls.every(([name]) => name.startsWith("Cloud"))).toBe(true);
});
const text =
  "start\n<<<<<<< HEAD\none\n||||||| base\nbefore\n=======\ntwo\n>>>>>>> topic\nend\n";
it("parses diff3, repeated blocks, CRLF and incomplete markers", () => {
  expect(blocks(text.repeat(2))).toHaveLength(2);
  expect(blocks(text)[0].base).toBe("before\n");
  expect(blocks(text.replaceAll("\n", "\r\n"))[0].ours).toBe("one\r\n");
  expect(blocks(text.slice(0, 35))).toHaveLength(0);
});
it("preserves unchanged lines and sends the original version on conflict resolution", async () => {
  const user = userEvent.setup();
  api.mockImplementation(async (name: string) => {
    if (name === "MergeStatus")
      return { operation: "merge", files: ["a"], staged: [], version: "index" };
    if (name === "ReadConflict")
      return {
        content: text,
        version: "token",
        hasOurs: true,
        hasTheirs: true,
      };
  });
  mount(<MergeDesk id="id" remote="origin" close={() => {}} />);
  await user.click(await screen.findByText("同时保留"));
  await user.click(screen.getByText("保存并标记解决"));
  expect(api).toHaveBeenCalledWith(
    "ResolveConflict",
    "id",
    "a",
    "token",
    "edit",
    "start\none\ntwo\nend\n",
  );
});
it("confirms the pinned submodule and passes the selected account and recursion flag", async () => {
  const user = userEvent.setup();
  api.mockImplementation(async (name: string) =>
    name === "UpdateSubmodules"
      ? "task"
      : [
          {
            name: "lib",
            path: "lib",
            target: "a12345",
            current: "",
            version: "stamp",
            state: "uninitialized",
          },
        ],
  );
  mount(
    <Submodules
      id="id"
      account="reader"
      st={st}
      close={() => {}}
      enter={() => {}}
    />,
  );
  await user.click(await screen.findByLabelText("递归处理多层子模块"));
  await user.click(await screen.findByText("初始化"));
  await user.click(await screen.findByText("确认更新"));
  expect(api).toHaveBeenCalledWith(
    "UpdateSubmodules",
    "id",
    [{ path: "lib", account: "reader", version: "stamp" }],
    true,
  );
});
