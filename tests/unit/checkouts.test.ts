import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkoutOf } from "../../server/checkouts.ts";
import { openLibrary } from "../../server/library.ts";

// Docs from several projects, and from a project's main checkout and its
// worktrees, are told apart in the dropdown. Git's layout is written by hand
// here (a `.git` folder, or a `.git` file pointing into the main checkout's),
// so these run without git.

let dir: string;

function write(path: string, text: string) {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
}

beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "md-display-checkouts-")));
  // proj: the main checkout, on main, with a worktree on branch feature/x
  write("proj/.git/HEAD", "ref: refs/heads/main\n");
  write("proj/.git/worktrees/x/HEAD", "ref: refs/heads/feature/x\n");
  write("proj/.git/worktrees/x/commondir", "../..\n");
  write("proj/LOG.md", "# Log, main\n");
  write("proj/docs/guide.md", "# Guide\n");
  write("worktrees/proj/x/.git", `gitdir: ${join(dir, "proj/.git/worktrees/x")}\n`);
  write("worktrees/proj/x/LOG.md", "# Log, feature/x\n");
  // other: a second project, its HEAD detached
  write("other/.git/HEAD", "0123456789abcdef0123456789abcdef01234567\n");
  write("other/README.md", "# Other\n");
  // plain: a folder outside git
  write("plain/notes.md", "# Notes\n");
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("checkoutOf", () => {
  it("finds a main checkout and its branch, from a folder inside it", async () => {
    expect(await checkoutOf(join(dir, "proj/docs"), "/nowhere")).toEqual({
      root: join(dir, "proj"),
      project: "proj",
      branch: "main",
      worktree: false,
    });
  });

  it("finds a worktree, naming its project after the main checkout", async () => {
    expect(await checkoutOf(join(dir, "worktrees/proj/x"), "/nowhere")).toEqual({
      root: join(dir, "worktrees/proj/x"),
      project: "proj",
      branch: "feature/x",
      worktree: true,
    });
  });

  it("names a detached HEAD by its commit", async () => {
    expect((await checkoutOf(join(dir, "other"), "/nowhere"))?.branch).toBe("detached at 0123456");
  });

  it("finds none for a folder outside git", async () => {
    expect(await checkoutOf(join(dir, "plain"), "/nowhere")).toBeNull();
  });

  it("stops below the home folder, even if that is a checkout", async () => {
    write("home/.git/HEAD", "ref: refs/heads/main\n");
    write("home/notes/n.md", "# N\n");
    expect(await checkoutOf(join(dir, "home/notes"), join(dir, "home"))).toBeNull();
  });
});

describe("listGrouped", () => {
  it("groups docs by checkout: projects in order, main before worktrees, folders outside git by name", async () => {
    const library = await openLibrary([
      join(dir, "worktrees/proj/x/LOG.md"),
      join(dir, "plain"),
      join(dir, "other"),
      join(dir, "proj"),
    ]);
    const listed = (await library.listGrouped()).map((d) => [d.group.label, d.group.kind, d.name]);
    expect(listed).toEqual([
      ["other · detached at 0123456", "main", "README.md"],
      ["📁 plain", "folder", "notes.md"],
      ["proj · main", "main", "LOG.md"],
      ["proj · main", "main", "docs/guide.md"],
      ["proj · feature/x", "worktree", "LOG.md"],
    ]);
  });
});
