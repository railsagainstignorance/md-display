import { groupLabel, type DocRef } from "../docs";

/** The dropdown at the top of the nav: docs under their checkout's heading (or their source's). */
export function fillDocSelect(select: HTMLSelectElement, docs: DocRef[], activeId: string): void {
  const groups = new Map<string, HTMLOptGroupElement>();
  for (const doc of docs) {
    const key = doc.group ? `${doc.source.key}:${doc.group.key}` : doc.source.key;
    let group = groups.get(key);
    if (!group) {
      group = document.createElement("optgroup");
      group.label = doc.group ? groupLabel(doc.group) : doc.source.label;
      groups.set(key, group);
    }
    group.append(new Option(doc.name, doc.id, false, doc.id === activeId));
  }
  select.replaceChildren(...groups.values());
}
