// @vitest-environment jsdom
import { act, render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { it, afterEach, vi, expect, beforeAll } from "vitest";
import { CloseGuard, usePendingEdit } from "./close-guard";

const bridge = vi.hoisted(() => ({ Emit: vi.fn(), On: vi.fn() }));
vi.mock("@wailsio/runtime", () => ({ Events: bridge }));
vi.mock("./api", () => ({
  isDesktop: true,
  errorMessage: (e: Error) => e.message,
}));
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
  vi.clearAllMocks();
});
function Editor({ save }: { save: () => Promise<void> }) {
  usePendingEdit(true, { path: "draft.txt", save, busy: false });
  return null;
}
async function requestClose() {
  await waitFor(() => expect(bridge.Emit).toHaveBeenCalledWith("editor:ready"));
  const request = bridge.On.mock.calls.find(
    ([name]) => name === "editor:request-close",
  )![1];
  act(() => {
    request();
  });
}
it("approves clean closes directly", async () => {
  render(<CloseGuard>clean</CloseGuard>);
  await requestClose();
  expect(bridge.Emit).toHaveBeenCalledWith("editor:close-approved");
});
it("keeps edits when cancelling or failing to save, then permits retry", async () => {
  const user = userEvent.setup();
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("磁盘文件已修改"))
    .mockResolvedValueOnce(undefined);
  render(
    <CloseGuard>
      <Editor save={save} />
    </CloseGuard>,
  );
  await requestClose();
  await user.click(screen.getByText("取消"));
  expect(save).not.toHaveBeenCalled();
  await requestClose();
  await user.click(screen.getByText("保存并关闭"));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(bridge.Emit).not.toHaveBeenCalledWith("editor:close-approved");
  await user.click(screen.getByText("保存并关闭"));
  expect(save).toHaveBeenCalledTimes(2);
  expect(bridge.Emit).toHaveBeenCalledWith("editor:close-approved");
});
it("only discards on explicit confirmation", async () => {
  const save = vi.fn();
  render(
    <CloseGuard>
      <Editor save={save} />
    </CloseGuard>,
  );
  await requestClose();
  await userEvent.click(screen.getByText("不保存"));
  expect(save).not.toHaveBeenCalled();
  expect(bridge.Emit).toHaveBeenCalledWith("editor:close-approved");
});
