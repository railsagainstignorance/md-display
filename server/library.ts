import { watch as watchFs, type FSWatcher } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { checkoutOf, type Checkout } from "./checkouts.ts";

// The files the server was started on: folders (searched for Markdown, as the
// page searches an opened folder) and single files. Paths the page asks for
// are '/'-separated and relative to the library's root, the folder holding
// them all. Only files inside the folders given (a file's own folder, for a
// file) can be read: the root can be far wider (two repos served at once make
// it their parent, holding every other project too).

const MARKDOWN_RE = /\.(md|markdown)$/i;
const SKIP_DIRS = new Set(["node_modules", ".git"]);
const MAX_DEPTH = 8;
const MAX_DOCS = 1000;
/** Editors often write a file in several steps; one change event per save. */
const SETTLE_MS = 50;

export class LibraryError extends Error {}

/** A doc as the page lists it: under its checkout (or served folder), named by its path there. */
export interface DocListing {
  /** Relative to the library's root: the doc's id in the page. */
  path: string;
  /** Relative to its group's folder: shown in the dropdown. */
  name: string;
  group: DocGroup;
}

export interface DocGroup {
  /** Tells groups apart. */
  key: string;
  /** "<project> · <branch>" for a checkout, "📁 <folder>" otherwise. */
  label: string;
  /** A project's main checkout, one of its worktrees, or a folder outside git. */
  kind: "main" | "worktree" | "folder";
}

export interface Library {
  /** The folder holding everything served, as a real path. */
  root: string;
  /** Shown in the page's doc list, and in the terminal. */
  label: string;
  /** The doc to open first: the file given, when started on one file. */
  startDoc: string | null;
  listDocs(): Promise<string[]>;
  /** The docs grouped by checkout: projects in order, each main checkout before its worktrees. */
  listGrouped(): Promise<DocListing[]>;
  /** The file at `path` under the root, as a real path; null if it's outside the root, hidden or missing. */
  resolve(path: string): Promise<string | null>;
  /** Calls `onChange` with each changed file's path; returns a function that stops watching. */
  watch(onChange: (path: string) => void): () => void;
}

export function isMarkdown(path: string): boolean {
  return MARKDOWN_RE.test(path);
}

/** A library of the given files and folders (the current folder when none are given). */
export async function openLibrary(args: string[]): Promise<Library> {
  const entries: { path: string; isDir: boolean }[] = [];
  for (const arg of args.length ? args : ["."]) {
    let path: string;
    try {
      path = await realpath(resolve(arg));
    } catch {
      throw new LibraryError(`${arg} doesn't exist.`);
    }
    const isDir = (await stat(path)).isDirectory();
    if (!isDir && !isMarkdown(path)) throw new LibraryError(`${arg} isn't a Markdown file (.md or .markdown).`);
    entries.push({ path, isDir });
  }
  const root = commonFolder(entries.map((e) => (e.isDir ? e.path : dirname(e.path))));
  const toDocPath = (path: string) => relative(root, path).split(sep).join("/");
  /** The folders files may be read from: each folder given, and each file's own folder. */
  const readable = entries.map((e) => (e.isDir ? e.path : dirname(e.path)));
  const only = entries.length === 1 ? entries[0] : null;

  async function listDocs(): Promise<string[]> {
    const found = new Set<string>();
    for (const entry of entries) {
      if (entry.isDir) await collectDocs(entry.path, 0, found);
      else found.add(entry.path);
    }
    return [...found].map(toDocPath).sort(byFolderThenName);
  }

  return {
    root,
    label: only && !only.isDir ? basename(only.path) : basename(root) || root,
    startDoc: only && !only.isDir ? toDocPath(only.path) : null,

    listDocs,

    async listGrouped() {
      const checkouts = new Map<string, Promise<Checkout | null>>();
      const listed = await Promise.all(
        (await listDocs()).map(async (path): Promise<DocListing & { order: string }> => {
          const file = resolve(root, ...path.split("/"));
          const folder = dirname(file);
          if (!checkouts.has(folder)) checkouts.set(folder, checkoutOf(folder));
          const checkout = await checkouts.get(folder)!;
          if (checkout) {
            const kind = checkout.worktree ? "worktree" : "main";
            return {
              path,
              name: relative(checkout.root, file).split(sep).join("/"),
              group: { key: `git:${checkout.root}`, label: `${checkout.project} · ${checkout.branch}`, kind },
              order: `${checkout.project}\0${kind === "main" ? 0 : 1}\0${checkout.branch}`,
            };
          }
          // Outside git: under the folder it was found in (the folder given, or a file's own).
          const served = readable.filter((f) => file.startsWith(f + sep)).sort((a, b) => b.length - a.length)[0] ?? folder;
          return {
            path,
            name: relative(served, file).split(sep).join("/"),
            group: { key: `folder:${served}`, label: `📁 ${basename(served)}`, kind: "folder" },
            order: `${basename(served)}\0\0${served}`,
          };
        }),
      );
      return listed
        .sort((a, b) => a.order.localeCompare(b.order) || byFolderThenName(a.name, b.name))
        .map(({ order: _, ...doc }) => doc);
    },

    async resolve(path) {
      // Only '/' separates: a backslash (a separator on Windows) or a drive
      // colon could otherwise slip a hidden name past the check on each part.
      if (/[\\:\0]/.test(path)) return null;
      const parts = path.split("/");
      if (parts.some(isHiddenOrRelative)) return null;
      try {
        // The real path, so a link inside the folder can't lead out of it, or to a hidden file in it.
        const real = await realpath(resolve(root, ...parts));
        if (!readable.some((folder) => real.startsWith(folder.endsWith(sep) ? folder : folder + sep))) return null;
        if (relative(root, real).split(sep).some(isHiddenOrRelative) || !(await stat(real)).isFile()) return null;
        return real;
      } catch {
        return null;
      }
    },

    watch(onChange) {
      const timers = new Map<string, NodeJS.Timeout>();
      const changed = (path: string) => {
        clearTimeout(timers.get(path));
        timers.set(
          path,
          setTimeout(() => {
            timers.delete(path);
            onChange(toDocPath(path));
          }, SETTLE_MS),
        );
      };
      const watchers: FSWatcher[] = entries.map((entry) => {
        // A single file is watched through its folder: editors that save by
        // replacing the file would otherwise leave the watcher on the old one.
        const folder = entry.isDir ? entry.path : dirname(entry.path);
        const watcher = watchFs(folder, { recursive: entry.isDir }, (_, name) => {
          if (!name) return;
          const path = resolve(folder, name.toString());
          // Changes the page could never ask for (`.env`, `.git/…`) aren't reported, not even by name.
          const parts = relative(root, path).split(sep);
          if (parts.some(isHiddenOrRelative)) return;
          if (entry.isDir || path === entry.path) changed(path);
        });
        watcher.on("error", () => {}); // A watched folder removed: nothing more to report.
        return watcher;
      });
      return () => {
        for (const watcher of watchers) watcher.close();
        for (const timer of timers.values()) clearTimeout(timer);
      };
    },
  };
}

/** A path part that's hidden (`.env`, `.git`), empty, or `.`/`..`. */
function isHiddenOrRelative(part: string): boolean {
  return !part || part.startsWith(".");
}

function commonFolder(folders: string[]): string {
  let common = folders[0];
  for (const folder of folders.slice(1)) {
    while (folder !== common && !folder.startsWith(common.endsWith(sep) ? common : common + sep)) {
      common = dirname(common);
    }
  }
  return common;
}

async function collectDocs(dir: string, depth: number, out: Set<string>): Promise<void> {
  let names;
  try {
    names = await readdir(dir, { withFileTypes: true });
  } catch {
    return; // Unreadable: skipped, as the page skips what it can't open.
  }
  for (const entry of names) {
    if (out.size >= MAX_DOCS) return;
    if (entry.name.startsWith(".")) continue;
    const path = resolve(dir, entry.name);
    if (entry.isFile() && isMarkdown(entry.name)) out.add(path);
    else if (entry.isDirectory() && depth < MAX_DEPTH && !SKIP_DIRS.has(entry.name)) await collectDocs(path, depth + 1, out);
  }
}

/** Top-level docs first, then each folder's, alphabetically (as the page lists an opened folder). */
function byFolderThenName(a: string, b: string): number {
  const depth = (p: string) => p.split("/").length;
  return depth(a) - depth(b) || a.localeCompare(b);
}
