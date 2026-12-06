import { baseName } from "./render/links";
import type { DocGroup, DocSource } from "./source/types";

export interface DocRef {
  /** `<source key>/<path>`, as used in the page URL (`?doc=`). */
  id: string;
  source: DocSource;
  path: string;
  name: string;
  /** File name to download the doc's source as. */
  fileName: string;
  /** Its checkout or folder, when the source tells (the local server does). */
  group?: DocGroup;
}

/** A group's heading: a worktree says so, so a branch is never taken for the main checkout. */
export function groupLabel(group: DocGroup): string {
  return group.kind === "worktree" ? `${group.label} (worktree)` : group.label;
}

export async function listDocRefs(source: DocSource): Promise<DocRef[]> {
  return (await source.listDocs()).map(({ path, name, group }) => ({
    id: `${source.key}/${path}`,
    source,
    path,
    name: name ?? path,
    fileName: baseName(path),
    group,
  }));
}
