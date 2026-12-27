import { useState, useEffect, useMemo, useRef } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { Checkout, WorkingTreePage, FileStatus } from "./types";
import {
  buildFileTree,
  findTreeNode,
  folderPaths,
  parentPath,
  type FileTreeNode,
} from "./file-tree";

export function useWorkingTree(
  c: Checkout,
  files: FileStatus[],
  filter: string,
  fileView: "changes" | "all",
  treeSelected: string,
) {
  const client = useQueryClient();
  const [expandedFolders, setExpandedFolders] = useState(new Set<string>());
  const [includeIgnored, setIncludeIgnored] = useState(false);
  const [treeOffsets, setTreeOffsets] = useState(new Map<string, number[]>());
  const [folderView, setFolderView] = useState("");
  const viewKey = c.id + ":" + fileView;
  function loadMore(path: string, offset: number) {
    setTreeOffsets((old) => {
      const pages = old.get(path) || [0];
      if (pages.includes(offset)) return old;
      return new Map(old).set(path, [...pages, offset]);
    });
  }
  const [isExpandingTree, setIsExpandingTree] = useState(false);
  const expandRun = useRef(0);
  const directoryQuery = (path: string, offset: number) => ({
    queryKey: ["git", "file-tree", c.id, includeIgnored, path, offset] as const,
    queryFn: () => api("GitTreeChildren", c.id, path, offset, includeIgnored),
    staleTime: 15_000,
    retry: false as const,
  });
  const fileTreeActive = fileView === "all";
  const trackedCount = useQuery({
    queryKey: ["git", "tree-count", c.id],
    queryFn: () => api("GitTreeCount", c.id),
    enabled: fileTreeActive,
    staleTime: 30_000,
    retry: false,
  });
  const requests =
    fileTreeActive && folderView === viewKey
      ? [...expandedFolders].flatMap((path) =>
          (treeOffsets.get(path) || [0]).map((offset) => ({ path, offset })),
        )
      : [];
  const directories = useQueries({
    queries: requests.map(({ path, offset }) => directoryQuery(path, offset)),
  });
  const results = new Map<
    string,
    {
      pages: WorkingTreePage[];
      fetching: boolean;
      error?: unknown;
      retry?: () => void;
    }
  >();
  requests.forEach(({ path }, i) => {
    const q = directories[i];
    const current = results.get(path) || { pages: [], fetching: false };
    if (q.data) current.pages.push(q.data);
    if (q.isFetching || (q.isPending && !q.isError)) current.fetching = true;
    if (q.isError) {
      current.error = q.error;
      current.retry = () => {
        void q.refetch();
      };
    }
    results.set(path, current);
  });
  const statusByPath = useMemo(
    () => new Map(files.map((file) => [file.path, file])),
    [files],
  );
  const searchTerm = filter.trim().toLowerCase();
  const filtered = useMemo(
    () => files.filter((f) => f.path.toLowerCase().includes(searchTerm)),
    [files, searchTerm],
  );
  const lazyNodes = (dir: string): FileTreeNode[] =>
    (results.get(dir)?.pages || []).flatMap((page) =>
      page.entries.flatMap((entry) => {
        const children =
          entry.directory && expandedFolders.has(entry.path)
            ? lazyNodes(entry.path)
            : [];
        if (
          searchTerm &&
          !entry.directory &&
          !entry.path.toLowerCase().includes(searchTerm)
        )
          return [];
        return [
          {
            name: entry.path.slice(entry.path.lastIndexOf("/") + 1),
            path: entry.path,
            isDir: entry.directory,
            hasChildren: entry.hasChildren,
            ignored: entry.ignored,
            children,
            file: entry.directory
              ? undefined
              : statusByPath.get(entry.path) || {
                  path: entry.path,
                  originalPath: "",
                  index: " ",
                  worktree: " ",
                  tracked: entry.tracked,
                  ignored: entry.ignored,
                },
          },
        ];
      }),
    );
  const changes = useMemo(
    () => (fileTreeActive ? [] : buildFileTree(filtered)),
    [filtered, fileTreeActive],
  );
  const tree =
    fileView === "all"
      ? [
          {
            name: c.name,
            path: "",
            isDir: true,
            hasChildren: true,
            children: lazyNodes(""),
          },
        ]
      : changes;
  const selectedNode = useMemo(
    () => findTreeNode(tree, treeSelected),
    [tree, treeSelected],
  );
  const createBase = selectedNode
    ? selectedNode.isDir
      ? selectedNode.path
      : parentPath(selectedNode.path)
    : "";
  useEffect(() => {
    if (folderView === viewKey || !tree.length) return;
    setFolderView(viewKey);
    expandRun.current++;
    setIsExpandingTree(false);
    setTreeOffsets(new Map());
    setExpandedFolders(
      new Set(fileView === "changes" ? folderPaths(tree) : [""]),
    );
  }, [tree, folderView, viewKey, fileView]);
  const expandAllTree = async () => {
    const token = ++expandRun.current;
    const open = new Set<string>();
    const queue = [{ path: "", depth: 0 }];
    setTreeOffsets(new Map());
    setExpandedFolders(new Set([""]));
    setIsExpandingTree(true);
    try {
      while (queue.length && open.size < 24 && expandRun.current === token) {
        const { path, depth } = queue.shift()!;
        open.add(path);
        setExpandedFolders(new Set(open));
        try {
          const page = await client.fetchQuery(directoryQuery(path, 0));
          // Root=0: automatically open root plus at most two nested levels.
          if (depth < 2)
            for (const entry of page.entries) {
              if (
                entry.directory &&
                entry.hasChildren &&
                queue.length + open.size < 24
              )
                queue.push({ path: entry.path, depth: depth + 1 });
            }
        } catch {
          /* The row shows a retry action. Other folders can still load. */
        }
      }
    } finally {
      if (expandRun.current === token) setIsExpandingTree(false);
    }
  };
  const collapseAllTree = () => {
    expandRun.current++;
    setIsExpandingTree(false);
    setExpandedFolders(new Set());
  };
  const toggleTreeFolder = (path: string) => {
    expandRun.current++;
    setIsExpandingTree(false);
    setExpandedFolders((old) => {
      if (!old.has(path)) return new Set([...old, path]);
      return new Set(
        [...old].filter(
          (entry) =>
            entry !== path && !(path ? entry.startsWith(path + "/") : true),
        ),
      );
    });
  };
  const toggleIgnored = () => {
    expandRun.current++;
    setIsExpandingTree(false);
    setTreeOffsets(new Map());
    setExpandedFolders(new Set([""]));
    setIncludeIgnored(!includeIgnored);
  };
  useEffect(
    () => () => {
      expandRun.current++;
    },
    [],
  );
  return {
    tree,
    filtered,
    searchTerm,
    results,
    trackedCount,
    expandedFolders,
    setExpandedFolders,
    loadMore,
    isExpandingTree,
    includeIgnored,
    toggleIgnored,
    expandAllTree,
    collapseAllTree,
    toggleTreeFolder,
    createBase,
  };
}
