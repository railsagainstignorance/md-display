import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";

// Which git checkout a served file is in, read from the files alone (git
// itself isn't run): docs from several projects, and from a project's main
// checkout and its worktrees, are told apart in the page's dropdown.
//
// A main checkout holds a `.git` folder; a worktree a `.git` file naming its
// git folder (`gitdir: …`), whose `commondir` leads back to the main
// checkout's. The branch is read from that git folder's HEAD.

export interface Checkout {
  /** The checkout's folder. */
  root: string;
  /** The project: the main checkout's folder name. */
  project: string;
  /** The branch checked out, or `detached at <sha>`. */
  branch: string;
  /** A worktree, not the main checkout. */
  worktree: boolean;
}

/**
 * The checkout holding `folder`, looking up from it; null when there's none.
 * The search stops below the home folder: one kept under git (for dotfiles,
 * say) would otherwise claim every folder in it.
 */
export async function checkoutOf(folder: string, home = homedir()): Promise<Checkout | null> {
  for (let dir = resolve(folder); dir !== home && dir !== dirname(dir); dir = dirname(dir)) {
    const found = await readCheckout(dir);
    if (found) return found;
  }
  return null;
}

async function readCheckout(root: string): Promise<Checkout | null> {
  const dotGit = resolve(root, ".git");
  let isDir: boolean;
  try {
    isDir = (await stat(dotGit)).isDirectory();
  } catch {
    return null;
  }
  try {
    let gitDir = dotGit;
    let commonDir = dotGit;
    if (!isDir) {
      const pointer = /^gitdir:\s*(.+)$/m.exec(await readFile(dotGit, "utf8"));
      if (!pointer) return null;
      gitDir = resolve(root, pointer[1].trim());
      const common = await readFile(resolve(gitDir, "commondir"), "utf8").catch(() => null);
      commonDir = common ? resolve(gitDir, common.trim()) : gitDir;
    }
    const head = (await readFile(resolve(gitDir, "HEAD"), "utf8")).trim();
    const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    return {
      root,
      // The common git folder is the main checkout's `.git`; its parent is the project.
      project: basename(basename(commonDir) === ".git" ? dirname(commonDir) : root),
      branch: ref ? ref[1] : `detached at ${head.slice(0, 7)}`,
      worktree: !isDir,
    };
  } catch {
    return null; // Not a checkout git can read either: treated as a plain folder.
  }
}
