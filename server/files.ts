import type { IncomingMessage, ServerResponse } from "node:http";
import { sep } from "node:path";
import { guard, send, sendFile } from "./app.ts";
import type { Library } from "./library.ts";

// `--run-html`: the files the docs link to (an HTML map, say), served so they
// work as pages: scripts run, and they load what they need from the web (a
// map's library and tiles, which need an http:// page to send a Referer).
//
// They're served from a second port: to the browser a different site, so a
// page there can't read md-display's API (it only answers its own page, see
// app.ts) or its files. What such a page can still do is what any web page
// can: run scripts and reach the network. Hence it's opt-in: a doc's files can
// come from anyone (a cloned repo, say).
//
// A file is at its full path (`/Users/me/proj/out/map.html`): every folder
// served, from any project or checkout, has an address of its own on the one
// port, and a page's relative links to its own files just work. Only files
// the library can read are served: inside the folders given, nothing hidden.

/** The URL path of the library's root folder: its full path, each part encoded. */
export function rootUrlPath(root: string): string {
  return root
    .split(sep)
    .filter(Boolean)
    .map((part) => `/${encodeURIComponent(part)}`)
    .join("");
}

export function createFileServer({ library, anyHost }: { library: Library; anyHost: boolean }) {
  const rootParts = library.root.split(sep).filter(Boolean);
  return (req: IncomingMessage, res: ServerResponse) => {
    // Same-site: md-display's page on the main port links here, and a page here loads its own files.
    // Not cross-site: any site the reader visits could otherwise run a served .js or probe for a file.
    if (!guard(req, res, { anyHost, sites: ["same-origin", "same-site", "none"], policy: "same-site" })) return;
    let parts: string[];
    try {
      parts = new URL(req.url ?? "/", "http://localhost").pathname.split("/").filter(Boolean).map(decodeURIComponent);
    } catch {
      return send(res, 400, "Bad path");
    }
    // Under the library's root, then the library's own checks: folders given, nothing hidden, real paths.
    if (parts.length <= rootParts.length || rootParts.some((part, i) => parts[i] !== part)) {
      return send(res, 404, "Not found");
    }
    library.resolve(parts.slice(rootParts.length).join("/")).then(
      (file) => (file ? sendFile(req, res, file) : send(res, 404, "Not found")),
      () => send(res, 500, "Couldn't read the file."),
    );
  };
}
