export interface ToolbarActions {
  openFiles(): void;
  openFolder(): void;
  reopen(): void;
  reload(): void;
  toggleRaw(): void;
  /** Between a Marp doc's slides and its document view. */
  toggleView(): void;
  toggleNotes(): void;
  present(): void;
  copyForSlack(): Promise<void>;
  print(): void;
  download(): void;
}

export interface OpenState {
  /** Name of a remembered file or folder the browser needs permission to reopen. */
  reopenName?: string;
  /** The open files can't be watched, so offer a manual reload. */
  canReload: boolean;
}

/** A plain doc, a Marp deck shown as a document, or a deck shown as slides. */
export type ToolbarMode = "document" | "deck-document" | "slides";

/**
 * A button's label: in full, and short for the narrow nav, where the full one
 * would be cut to the same few letters as its neighbours'. A plain string is
 * used at both widths.
 */
type Label = string | { full: string; short: string };

const RAW_LABELS: Record<"show" | "hide", Label> = {
  show: { full: "📝 Show raw Markdown", short: "📝 raw md" },
  hide: { full: "📝 Show rendered view", short: "📝 rendered" },
};
const NOTES_LABELS: Record<"show" | "hide", Label> = {
  show: { full: "🗒️ Show speaker notes", short: "🗒️ notes" },
  hide: { full: "🗒️ Hide speaker notes", short: "🗒️ notes" },
};
const PRINT_LABELS: Record<"document" | "slides" | "notes", Label> = {
  document: { full: "🖨️ Print / Save as PDF", short: "🖨️ save pdf" },
  slides: { full: "🖨️ Save slides as PDF", short: "🖨️ save pdf" },
  notes: { full: "🖨️ Save slides + notes as PDF", short: "🖨️ pdf+notes" },
};
const VIEW_LABELS: Record<"document" | "slides", Label> = {
  document: { full: "📄 Show as document", short: "📄 doc" },
  slides: { full: "🎞️ Show as slides", short: "🎞️ slides" },
};
const SLACK_LABELS: Record<"ready" | "copied" | "failed", Label> = {
  ready: { full: "📋 Copy for Slack", short: "📋 copy" },
  copied: { full: "✅ Copied!", short: "✅ copied" },
  failed: { full: "⚠️ Copy failed", short: "⚠️ failed" },
};
const PRESENT_KEYS = ["▶️ Present (f)", "t thumbnails", "n notes", "c timer", "i contents"];

/** The nav's buttons: Open (files), Document (acts on the doc as a whole) and, for a deck, Slides. */
export class Toolbar {
  readonly rawButton: HTMLButtonElement;
  readonly reloadButton: HTMLButtonElement;
  readonly viewButton: HTMLButtonElement;
  private readonly reopenButton: HTMLButtonElement;
  private readonly notesButton: HTMLButtonElement;
  private readonly printButton: HTMLButtonElement;
  private readonly arrange: (mode: ToolbarMode) => Node[];
  private mode: ToolbarMode = "document";
  private notesShown = false;

  constructor(
    private readonly container: HTMLElement,
    actions: ToolbarActions,
  ) {
    this.reopenButton = button("", actions.reopen);
    this.reloadButton = button(
      { full: "🔄 Reload", short: "🔄 reload" },
      actions.reload,
      "Shortcut: l. This browser can't watch files for changes.",
    );
    this.rawButton = button(RAW_LABELS.show, actions.toggleRaw, "Shortcut: r");
    this.viewButton = button("", actions.toggleView, "Shortcut: s");
    this.notesButton = button(NOTES_LABELS.show, actions.toggleNotes, "Shortcut: n");
    this.printButton = button(PRINT_LABELS.document, actions.print);
    const present = button({ full: "", short: "▶️ present" }, actions.present, "Shortcut: f");
    // Each key stays on one line with its name when the label wraps.
    const presentFull = present.querySelector(".label-full")!;
    PRESENT_KEYS.forEach((label, i) => {
      if (i) presentFull.append(" · ");
      const keep = document.createElement("span");
      keep.className = "keep";
      keep.textContent = label;
      presentFull.append(keep);
    });
    const slack = button(SLACK_LABELS.ready, async () => {
      try {
        await actions.copyForSlack();
        setLabel(slack, SLACK_LABELS.copied);
      } catch {
        setLabel(slack, SLACK_LABELS.failed);
      }
      setTimeout(() => setLabel(slack, SLACK_LABELS.ready), 1500);
    });
    const download = button({ full: "⬇️ Download raw Markdown", short: "⬇️ downld" }, actions.download);

    const open = [
      heading("Open"),
      button({ full: "📄 Open file…", short: "📄 file" }, actions.openFiles, "Or drop files or a folder on the page"),
      button(
        { full: "📁 Open folder…", short: "📁 folder" },
        actions.openFolder,
        "Opening the folder lets docs show their images and link to each other",
      ),
      this.reopenButton,
      this.reloadButton,
    ];
    // In slides view, the raw Markdown and printing act on the slides, so they move to the Slides group.
    this.arrange = (mode) =>
      mode === "slides"
        ? [
            ...open,
            heading("Document"),
            this.viewButton,
            slack,
            download,
            heading("Slides"),
            this.rawButton,
            this.notesButton,
            present,
            this.printButton,
          ]
        : [
            ...open,
            heading("Document"),
            this.rawButton,
            slack,
            this.printButton,
            download,
            ...(mode === "deck-document" ? [heading("Slides"), this.viewButton] : []),
          ];
    this.setMode("document");
    this.setOpenState({ canReload: false });
  }

  setMode(mode: ToolbarMode): void {
    this.mode = mode;
    setLabel(this.viewButton, mode === "slides" ? VIEW_LABELS.document : VIEW_LABELS.slides);
    this.updatePrintLabel();
    this.container.replaceChildren(...this.arrange(mode));
  }

  setOpenState({ reopenName, canReload }: OpenState): void {
    this.reopenButton.hidden = !reopenName;
    setLabel(this.reopenButton, { full: `↩️ Reopen ${reopenName ?? ""}`, short: "↩️ reopen" });
    this.reloadButton.hidden = !canReload;
  }

  setRawShown(shown: boolean): void {
    setLabel(this.rawButton, shown ? RAW_LABELS.hide : RAW_LABELS.show);
  }

  setNotesShown(shown: boolean): void {
    this.notesShown = shown;
    setLabel(this.notesButton, shown ? NOTES_LABELS.hide : NOTES_LABELS.show);
    this.updatePrintLabel();
  }

  private updatePrintLabel(): void {
    setLabel(
      this.printButton,
      this.mode !== "slides" ? PRINT_LABELS.document : this.notesShown ? PRINT_LABELS.notes : PRINT_LABELS.slides,
    );
  }
}

function heading(text: string): HTMLElement {
  const div = document.createElement("div");
  div.className = "toolbar-heading";
  div.textContent = text;
  return div;
}

/** Shows `label` on `b`: both versions, the narrow nav's CSS choosing between them. */
function setLabel(b: HTMLButtonElement, label: Label): void {
  if (typeof label === "string") {
    b.textContent = label;
    return;
  }
  const span = (className: string, text: string) => {
    const s = document.createElement("span");
    s.className = className;
    s.textContent = text;
    return s;
  };
  b.replaceChildren(span("label-full", label.full), span("label-short", label.short));
}

function button(label: Label, onClick: () => void, title?: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  setLabel(b, label);
  if (title) b.title = title;
  b.addEventListener("click", onClick);
  return b;
}
