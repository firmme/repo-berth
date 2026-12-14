import { describe, it, expect } from "vitest";
import { rowsFromState, filterRows } from "./App";
import { emptyState, type State } from "./types";

function fixture(): State {
  return {
    ...structuredClone(emptyState),
    repositories: [
      {
        id: "shared",
        owner: "team",
        name: "project",
        description: "Shared repo",
        cloneUrl: "https://github.com/team/project.git",
        url: "",
        private: true,
        language: "Go",
        updatedAt: "",
        favorite: true,
      },
    ],
    access: [
      {
        id: "a",
        accountId: "personal",
        repositoryId: "shared",
        push: true,
        syncedAt: "",
      },
      {
        id: "b",
        accountId: "work",
        repositoryId: "shared",
        push: true,
        syncedAt: "",
      },
    ],
    checkouts: [
      {
        id: "one",
        name: "project",
        repositoryId: "shared",
        path: "D:/personal/project",
        lastOpened: "2026-10-28T00:00:00Z",
        favorite: false,
        remotes: [],
      },
      {
        id: "two",
        name: "project",
        repositoryId: "shared",
        path: "D:/work/project",
        lastOpened: "2026-10-29T00:00:00Z",
        favorite: false,
        remotes: [],
      },
      {
        id: "local",
        name: "offline",
        repositoryId: "",
        path: "D:/offline",
        lastOpened: "",
        favorite: false,
        remotes: [],
      },
    ],
    groups: [{ id: "group", name: "Work", members: ["shared"] }],
  };
}
describe("repository projection", () => {
  it("merges shared remote access without merging local copies", () => {
    const rows = rowsFromState(fixture());
    expect(rows).toHaveLength(2);
    expect(rows[0].accountIDs).toEqual(["personal", "work"]);
    expect(rows[0].checkouts).toHaveLength(2);
    expect(rows[0].lastOpened).toBe("2026-10-29T00:00:00Z");
  });
  it("combines account, owner, search and visibility filters", () => {
    const st = fixture(),
      rows = rowsFromState(st);
    expect(
      filterRows(rows, "account:work", "D:/work", "team", "private", st),
    ).toHaveLength(1);
    expect(
      filterRows(rows, "account:personal", "", "", "public", st),
    ).toHaveLength(0);
    expect(filterRows(rows, "all", "offline", "", "local", st)[0].id).toBe(
      "local",
    );
  });
  it("uses real favorites, group membership and recent timestamps", () => {
    const st = fixture(),
      rows = rowsFromState(st);
    for (const scope of ["favorite", "group:group", "recent"])
      expect(
        filterRows(rows, scope, "", "", "all", st).map((r) => r.id),
      ).toEqual(["shared"]);
  });
  it("keeps all zero counts honest for first run", () =>
    expect(rowsFromState(emptyState)).toEqual([]));
  it("puts recently used repositories before unused ones", () => {
    const st = fixture();
    st.repositories.unshift({
      id: "unused",
      owner: "team",
      name: "aaa-unused",
      description: "",
      cloneUrl: "https://github.com/team/aaa-unused.git",
      url: "",
      private: false,
      language: "",
      updatedAt: "",
      favorite: false,
    });
    const ids = rowsFromState(st).map((r) => r.id);
    expect(ids[0]).toBe("shared");
    expect(ids.indexOf("shared")).toBeLessThan(ids.indexOf("unused"));
  });
  it("keeps local identity bindings discoverable after cloud access disappears", () => {
    const st = fixture();
    st.access = st.access.filter((a) => a.accountId !== "work");
    st.bindings = [
      {
        id: "work-origin",
        checkoutId: "two",
        remote: "origin",
        accountId: "work",
        profileId: "profile",
      },
      {
        id: "work-upstream",
        checkoutId: "two",
        remote: "upstream",
        accountId: "work",
        profileId: "profile",
      },
      {
        id: "removed",
        checkoutId: "one",
        remote: "origin",
        accountId: "",
        profileId: "old",
      },
    ];
    const rows = rowsFromState(st);
    expect(rows[0].accountIDs).toEqual(["personal", "work"]);
    expect(
      filterRows(rows, "account:work", "", "", "all", st).map((r) => r.id),
    ).toEqual(["shared"]);
    st.bindings = [];
    expect(
      filterRows(rowsFromState(st), "account:work", "", "", "all", st),
    ).toEqual([]);
  });
  it("deduplicates multiple remote bindings on unassociated local checkouts", () => {
    const st = fixture();
    st.bindings = ["origin", "upstream"].map((remote) => ({
      id: remote,
      checkoutId: "local",
      remote,
      accountId: "work",
      profileId: "profile",
    }));
    expect(rowsFromState(st).find((r) => r.id === "local")?.accountIDs).toEqual(
      ["work"],
    );
  });
});


it("sorts all cloud accounts by actual updated time without changing recent order", () => {
  const st = fixture();
  st.repositories[0].updatedAt = "2026-11-27T22:00:00Z";
  st.repositories.push(
    { ...st.repositories[0], id: "newest", name: "z", updatedAt: "2026-11-28T04:00:00+08:00" },
    { ...st.repositories[0], id: "newer", name: "b", updatedAt: "2026-11-28T00:00:00Z" },
    { ...st.repositories[0], id: "tie", name: "a", updatedAt: "2026-11-28T00:00:00Z" },
    { ...st.repositories[0], id: "unknown", name: "aaa", updatedAt: "" },
  );
  st.access.push({ id: "personal-z", accountId: "personal", repositoryId: "newest", push: false, syncedAt: "" });
  st.access.push({ id: "work-b", accountId: "work", repositoryId: "newer", push: false, syncedAt: "" });
  const rows = rowsFromState(st);
  expect(rows[0].id).toBe("shared");
  expect(filterRows(rows, "cloud", "", "", "all", st).map(r => r.id)).toEqual([
    "tie", "newer", "shared", "newest", "unknown",
  ]);
});

it("matches either slash in local-path search without replacing the native path", () => {
  const st = fixture();
  st.checkouts[0].path = String.raw`D:\personal\project`;
  expect(filterRows(rowsFromState(st), "local", "D:/personal/project", "", "all", st)[0].checkouts[0].path)
    .toBe(String.raw`D:\personal\project`);
});
