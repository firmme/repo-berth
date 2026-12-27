import { useState } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api, isDesktop } from "./api";
import type { Execute, Row } from "./catalog";
import type { Account, Checkout, GitStatus, Task } from "./types";
import { taskNames } from "./workspace-tools";

type Options = {
  checkout?: Checkout;
  remote: string;
  url?: string;
  status: UseQueryResult<GitStatus>;
  account?: Account;
  tasks: Task[];
  activeTasks: Task[];
  checkoutTasks: Task[];
  selected?: Row;
  busy: boolean;
  execute: Execute;
};

export function useRemoteActions({
  checkout,
  remote,
  url,
  status,
  account,
  tasks,
  activeTasks,
  checkoutTasks,
  selected,
  busy,
  execute,
}: Options) {
  const [request, setRequest] = useState<{ id: string; operation: string }>();
  const data = status.data;
  const saved = checkout?.remotes.find((r) => r.name === remote);
  const needsFetch = !!saved?.needsFetch;
  const tracking = data?.tracking?.find((t) => t.remote === remote);
  const matching = !!remote && data?.upstream?.startsWith(remote + "/");
  const ahead = needsFetch
    ? 0
    : (tracking?.ahead ?? (matching ? (data?.ahead ?? 0) : 0));
  const behind = needsFetch
    ? 0
    : (tracking?.behind ?? (matching ? (data?.behind ?? 0) : 0));
  const action =
    behind && !ahead ? "pull" : ahead && !behind ? "push" : "fetch";
  const available =
    !!checkout &&
    !checkout.plainDirectory &&
    !!data &&
    !status.isError &&
    !busy;
  const canSetupRemote = available && !remote;
  const networkDisabled =
    !available ||
    !remote ||
    !account ||
    account.status === "auth_required" ||
    !!request;
  const lastNetworkTask = tasks.find(
    (t) =>
      t.target === checkout?.id &&
      t.state === "succeeded" &&
      ["fetch", "pull", "push", "fetch-merge"].includes(t.kind),
  );
  const check = useQuery({
    queryKey: [
      "remote-update",
      checkout?.id,
      remote,
      url,
      data?.branch,
      tracking?.branch,
      account?.id,
      account?.status,
      lastNetworkTask?.id,
    ],
    queryFn: async () =>
      (await api("CheckRemoteUpdate", checkout!.id, remote)) ?? null,
    enabled:
      isDesktop &&
      available &&
      !!remote &&
      !needsFetch &&
      !data?.detached &&
      account?.status !== "auth_required",
    staleTime: 60000,
    refetchInterval: 120000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const remoteHasUpdates =
    !needsFetch && !!check.data?.updated && check.data.remote === remote;
  const related = activeTasks.filter(
    (t) =>
      (t.kind === "sync" &&
        (t.target === account?.id ||
          selected?.accountIDs.includes(t.target))) ||
      (t.kind === "clone" && t.target === selected?.repository?.id),
  );
  const visible = checkoutTasks.length ? checkoutTasks : related;
  const task = visible.find((t) => t.state === "running") ?? visible[0];
  let networkActivity = "";
  if (request && request.id === checkout?.id && !checkoutTasks.length)
    networkActivity = "正在启动 " + taskNames[request.operation] + "…";
  else if (task)
    networkActivity =
      (task.state === "queued" ? "排队中" : "进行中") +
      " · " +
      (taskNames[task.kind] || task.kind);
  else if (checkout && !checkout.plainDirectory && status.isPending)
    networkActivity = "正在读取仓库状态…";
  const networkTitle = !checkout
    ? "远端操作"
    : checkout.plainDirectory
      ? "普通目录"
      : remote
        ? taskNames[action] + " " + remote
        : data?.remotes.length
          ? "请选择远端"
          : "关联远程仓库";
  function description() {
    if (networkActivity) return networkActivity;
    if (!checkout) return "请先选择本地仓库";
    if (checkout.plainDirectory) return "仅本地文件";
    if (status.isError) return "状态读取失败";
    if (!remote)
      return data?.remotes.length ? "在远端菜单中选择" : "选择仓库或粘贴地址";
    if (account?.status === "auth_required") return "需要重新授权";
    if (!account) return "请选择访问账号";
    if (needsFetch) return "地址已变更，请先 Fetch";
    if (data?.detached) return "已分离 HEAD";
    if (remoteHasUpdates) return "远端有新提交";
    if (check.isError) return "远端更新检查失败";
    return status.dataUpdatedAt
      ? "状态更新 " +
          formatSyncTime(new Date(status.dataUpdatedAt).toISOString())
      : "等待状态同步";
  }
  async function network(operation: string) {
    if (!checkout || networkDisabled || (needsFetch && operation !== "fetch"))
      return;
    setRequest({ id: checkout.id, operation });
    try {
      await execute(() => api("GitNetwork", checkout.id, remote, operation));
    } finally {
      setRequest(undefined);
    }
  }
  return {
    network,
    networkDisabled,
    networkActivity,
    networkTitle,
    networkStatus: description(),
    remoteHasUpdates,
    canSetupRemote,
    needsFetch,
    ahead,
    behind,
    action,
  };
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
