import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { refreshCheckoutQueries } from "./git-refresh";

export function useWorkingRevision(id: string, path: string) {
  const client = useQueryClient();
  const previous = useRef<
    { id: string; path: string; revision: string } | undefined
  >(undefined);
  const { data: revision } = useQuery({
    queryKey: ["git", "revision", id, path],
    queryFn: () => api("WorkingRevision", id, path),
    enabled: !!path,
    refetchInterval: 12000,
    retry: false,
  });
  useEffect(() => {
    const last = previous.current;
    previous.current =
      revision === undefined ? undefined : { id, path, revision };
    if (
      last &&
      last.id === id &&
      last.path === path &&
      revision !== undefined &&
      last.revision !== revision
    ) {
      void refreshCheckoutQueries(client, id, [
        "file-info",
        "file-text",
        "file-preview",
        "diff",
      ]);
    }
  }, [client, id, path, revision]);
}
