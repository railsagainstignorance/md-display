import { storedValue, storeValue } from "./storage";

// The nav beside the doc, at one of three widths the reader cycles through
// with the button at the top left, remembered across visits. On a narrow
// window it gives the doc its width back without stacking above it.

export const NAV_WIDTHS = ["full", "narrow", "closed"] as const;
export type NavWidth = (typeof NAV_WIDTHS)[number];

const STORAGE_KEY = "mddisplay-nav-width";

/** What the button says it will do next, from each width. */
const NEXT_ACTION: Record<NavWidth, string> = {
  full: "Narrow the nav",
  narrow: "Hide the nav",
  closed: "Show the nav",
};

/** The width after `width` in the cycle full → narrow → closed → full. */
export function nextNavWidth(width: NavWidth): NavWidth {
  return NAV_WIDTHS[(NAV_WIDTHS.indexOf(width) + 1) % NAV_WIDTHS.length];
}

function isNavWidth(value: string | null): value is NavWidth {
  return (NAV_WIDTHS as readonly string[]).includes(value ?? "");
}

/** Windows where the full nav would leave the doc too little room (as app.css's narrow-screen query). */
const NARROW_WINDOW = "(max-width: 760px)";

/**
 * Wires `button` to cycle the nav's width, shown as `body[data-nav]`, starting
 * from the remembered one; with none remembered, full, or narrow on a narrow
 * window, such as a phone's.
 */
export function setUpNavWidth(button: HTMLButtonElement): void {
  const stored = storedValue("local", STORAGE_KEY);
  let width: NavWidth = isNavWidth(stored) ? stored : matchMedia(NARROW_WINDOW).matches ? "narrow" : "full";
  const apply = () => {
    document.body.dataset.nav = width;
    button.title = button.ariaLabel = NEXT_ACTION[width];
    button.ariaExpanded = String(width !== "closed");
  };
  apply();
  button.addEventListener("click", () => {
    width = nextNavWidth(width);
    storeValue("local", STORAGE_KEY, width);
    apply();
  });
}
