import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The page served by the local server (server/cli.ts) on a folder of its
// own, rather than by the preview server the other specs use.

const SOURCE = ["--disable-warning=ExperimentalWarning", "server/cli.ts"];
// What the release package runs, compiled by `npm run build` (as the
// preview server's command does before these specs start).
const COMPILED = ["dist-server/cli.js"];

const DOT_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="8"/></svg>';

let dir: string;
const servers: ChildProcess[] = [];

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

/** Starts md-display on `args`, resolving with the address it prints. */
function serve(...args: string[]): Promise<string> {
  return serveWith(SOURCE, ...args);
}

/** Starts `cli` on `args`; anything on stderr, a warning included, fails it. */
async function serveWith(cli: string[], ...args: string[]): Promise<string> {
  const port = await freePort();
  const child = spawn(
    process.execPath,
    [...cli, "--no-browser", "--port", String(port), ...args],
    { env: { ...process.env, MD_DISPLAY_HOME: join(dir, "home") } },
  );
  servers.push(child);
  return new Promise((resolve, reject) => {
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      const url = /http:\/\/\S+/.exec(out)?.[0];
      if (url) resolve(url);
    });
    child.stderr.on("data", (chunk) => reject(new Error(String(chunk))));
  });
}

test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "md-display-server-"));
  const files: Record<string, string> = {
    "notes/a.md": "# Doc A\n\n![dot](img/dot.svg)\n\n[to b](sub/b.md)\n",
    "notes/sub/b.md": "# Doc B\n",
    "notes/img/dot.svg": DOT_SVG,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
});

test.afterEach(() => {
  for (const child of servers.splice(0)) child.kill();
  rmSync(dir, { recursive: true, force: true });
});

test("serves the folder's docs with nothing to pick, images included", async ({ page }) => {
  await page.goto(await serve(join(dir, "notes")));
  await expect(page.locator("#mdd-rendered h1")).toHaveText("Doc A");
  await expect(page.locator('#mdd-doc-select optgroup[label="📁 notes"] option')).toHaveText(["a.md", "sub/b.md"]);
  await expect(page.locator('#mdd-doc-select optgroup[label="Demo"] option')).toHaveCount(2);
  const img = page.locator('#mdd-rendered img[alt="dot"]');
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(20);

  await page.getByText("to b", { exact: true }).click();
  await expect(page.locator("#mdd-rendered h1")).toHaveText("Doc B");
  await expect(page).toHaveURL(/\?doc=local%2Fsub%2Fb\.md$/);
});

test("tells a project's main checkout and its worktrees apart, and says which is shown", async ({ page }) => {
  // git's layout by hand: a main checkout on main, and a worktree on feature/x pointing into it
  const files: Record<string, string> = {
    "proj/.git/HEAD": "ref: refs/heads/main\n",
    "proj/.git/worktrees/x/HEAD": "ref: refs/heads/feature/x\n",
    "proj/.git/worktrees/x/commondir": "../..\n",
    "proj/LOG.md": "# Log on main\n",
    "wt/x/.git": `gitdir: ${join(dir, "proj/.git/worktrees/x")}\n`,
    "wt/x/LOG.md": "# Log on feature/x\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  await page.goto(await serve(join(dir, "proj/LOG.md"), join(dir, "wt/x/LOG.md")));
  const select = page.locator("#mdd-doc-select");
  await expect(select.locator('optgroup[label="proj · main"] option')).toHaveText(["LOG.md"]);
  await expect(select.locator('optgroup[label="proj · feature/x (worktree)"] option')).toHaveText(["LOG.md"]);

  const label = page.locator("#mdd-doc-group");
  await page.goto(`${new URL(page.url()).origin}/?doc=local%2Fproj%2FLOG.md`);
  await expect(page.locator("#mdd-rendered h1")).toHaveText("Log on main");
  await expect(label).toHaveText("proj · main");
  await expect(label).toHaveAttribute("data-kind", "main");
  await expect(page).toHaveTitle("LOG.md · proj · main · md-display");

  await select.selectOption("local/wt/x/LOG.md"); // switched with the dropdown
  await expect(page.locator("#mdd-rendered h1")).toHaveText("Log on feature/x");
  await expect(label).toHaveText("proj · feature/x (worktree)");
  await expect(label).toHaveAttribute("data-kind", "worktree");
  await expect(page).toHaveTitle("LOG.md · proj · feature/x (worktree) · md-display");
});

test("the compiled server, as packaged for release, serves the same", async ({ page }) => {
  await page.goto(await serveWith(COMPILED, join(dir, "notes")));
  await expect(page.locator("#mdd-rendered h1")).toHaveText("Doc A");
  await expect(page.locator('#mdd-doc-select optgroup[label="📁 notes"] option')).toHaveText(["a.md", "sub/b.md"]);
  writeFileSync(join(dir, "notes/a.md"), "# Doc A, edited\n");
  await expect(page.locator("#mdd-rendered h1")).toHaveText("Doc A, edited", { timeout: 5000 });
});

test("updates live when a file changes, with no Reload button", async ({ page }) => {
  await page.goto(await serve(join(dir, "notes")));
  await expect(page.locator("#mdd-rendered h1")).toHaveText("Doc A");
  writeFileSync(join(dir, "notes/a.md"), "# Doc A, edited\n");
  await expect(page.locator("#mdd-rendered h1")).toHaveText("Doc A, edited", { timeout: 5000 });
  await expect(page.getByRole("button", { name: "🔄 Reload" })).toBeHidden();
});

test("a doc can't send the reader to a file that would run as md-display", async ({ page, request }) => {
  const evil = "<script>fetch('/api/docs')</script>";
  writeFileSync(join(dir, "notes/evil.html"), evil);
  writeFileSync(join(dir, "notes/evil.svg"), `<svg xmlns="http://www.w3.org/2000/svg">${evil}</svg>`);
  const base = await serve(join(dir, "notes"));
  const absolute = new URL("/api/file?path=evil.svg", base).href;
  writeFileSync(
    join(dir, "notes/a.md"),
    `# Doc A\n\n[site-absolute](/api/file?path=evil.html) · [absolute](${absolute}) · [web](https://example.com)\n`,
  );
  await page.goto(base);

  // Links into md-display's own address are turned off; others are left alone.
  await expect(page.getByText("site-absolute", { exact: true })).not.toHaveAttribute("href");
  await expect(page.getByText("absolute", { exact: true })).not.toHaveAttribute("href");
  await expect(page.getByText("web", { exact: true })).toHaveAttribute("href", "https://example.com");

  // Opened directly, a file is sandboxed, and anything that could run is a download.
  for (const [path, download] of [["evil.html", true], ["evil.svg", true], ["img/dot.svg", true], ["a.md", false]] as const) {
    const res = await request.get(new URL(`/api/file?path=${path}`, base).href);
    expect(res.headers()["content-security-policy"]).toMatch(/^sandbox;/);
    expect(res.headers()["content-disposition"]).toBe(download ? "attachment" : undefined);
  }
});

test("another site can't load a doc's files, even to see if they're there", async ({ request }) => {
  const file = new URL("/api/file?path=img/dot.svg", await serve(join(dir, "notes"))).href;
  for (const site of ["cross-site", "same-site"]) {
    expect((await request.get(file, { headers: { "sec-fetch-site": site } })).status()).toBe(403);
  }
  const own = await request.get(file, { headers: { "sec-fetch-site": "same-origin" } });
  expect(own.status()).toBe(200);
  expect(own.headers()["cross-origin-resource-policy"]).toBe("same-origin");
});

test("a doc's CSS styles only the doc, and can't load anything", async ({ page }) => {
  const leak = "http://127.0.0.1:9/leak";
  writeFileSync(
    join(dir, "notes/a.md"),
    `# Doc A\n\n<style>h1 { color: rgb(1, 2, 3) }\n#mdd-nav, & ~ #mdd-raw-source { outline: 7px solid red }\n` +
      `:root:has(option[value*="b.md"]) :scope { background-image: url(${leak}) }\n` +
      `:scope { --x: \\75 rl(${leak}); background-image: var(--x) }</style>\n`,
  );
  writeFileSync(
    join(dir, "notes/deck.md"),
    "---\nmarp: true\nstyle: |\n  section { color: rgb(4, 5, 6); }\n  } #mdd-toolbar { outline: 7px solid red } .x {\n---\n# Slide\n",
  );
  const requested: string[] = [];
  page.on("request", (req) => requested.push(req.url()));
  const base = await serve(join(dir, "notes"));
  const outline = (selector: string) => page.locator(selector).evaluate((el) => getComputedStyle(el).outlineStyle);

  await page.goto(base);
  await expect(page.locator("#mdd-rendered h1")).toHaveCSS("color", "rgb(1, 2, 3)");
  expect(await outline("#mdd-nav")).toBe("none");
  expect(await outline("#mdd-raw-source")).toBe("none");

  await page.goto(`${base}?doc=local%2Fdeck.md`);
  await expect(page.locator("#mdd-rendered section").first()).toHaveCSS("color", "rgb(4, 5, 6)");
  expect(await outline("#mdd-toolbar")).toBe("none");
  expect(requested.filter((url) => url.startsWith(leak))).toEqual([]);
});

test("started on one file, opens it; --no-demo leaves the demo out", async ({ page }) => {
  const url = await serve("--no-demo", join(dir, "notes/sub/b.md"));
  expect(url).toMatch(/\?doc=local%2Fb\.md$/);
  await page.goto(url);
  await expect(page.locator("#mdd-rendered h1")).toHaveText("Doc B");
  await expect(page.locator("#mdd-doc-select option")).toHaveText(["b.md"]);
});

test.describe("--run-html", () => {
  // A map page as a project might generate one: a script, and a file beside it it loads.
  const MAP = `<!doctype html><title>map</title><script src="data.js"></script>
<script>
  document.title = "ran: " + window.DATA;
  // md-display's API, from this other site: refused (it answers only its own page)
  fetch(new URLSearchParams(location.search).get("api"))
    .then((r) => r.text(), (e) => "blocked")
    .then((t) => { document.body.dataset.api = t.includes("md-display") || t.includes("Doc A") ? "read" : "refused"; });
</script>`;

  function writeMap() {
    mkdirSync(join(dir, "notes/out"), { recursive: true });
    writeFileSync(join(dir, "notes/out/map.html"), MAP);
    writeFileSync(join(dir, "notes/out/data.js"), 'window.DATA = "from data.js";');
    writeFileSync(join(dir, "notes/a.md"), "# Doc A\n\n[the map](out/map.html#zoom)\n");
  }

  test("opens a linked page from the file port, where it runs but can't read md-display", async ({ page, context }) => {
    writeMap();
    const htmlPort = await freePort();
    const base = await serve("--run-html", "--html-port", String(htmlPort), join(dir, "notes"));
    await page.goto(base);
    const link = page.getByText("the map", { exact: true });
    const href = await link.getAttribute("href");
    expect(href).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${htmlPort}/.+/notes/out/map\\.html#zoom$`));
    await expect(link).toHaveAttribute("target", "_blank");

    const api = new URL("/api/docs", base).href;
    const map = await context.newPage();
    await map.goto(`${href!.replace("#zoom", "")}?api=${encodeURIComponent(api)}`);
    await expect(map).toHaveTitle("ran: from data.js");
    await expect(map.locator("body")).toHaveAttribute("data-api", "refused");
  });

  test("serves only files md-display can read: inside the folders given, nothing hidden", async ({ request }) => {
    writeMap();
    writeFileSync(join(dir, "notes/.secret.html"), "secret");
    writeFileSync(join(dir, "outside.html"), "outside");
    const htmlPort = await freePort();
    await serve("--run-html", "--html-port", String(htmlPort), join(dir, "notes"));
    const at = (path: string) => request.get(`http://127.0.0.1:${htmlPort}${path}`);
    // the real path: md-display serves files at theirs (the temp folder is reached through a link on macOS)
    const notes = realpathSync(join(dir, "notes")).split("/").map(encodeURIComponent).join("/");
    expect((await at(`${notes}/out/map.html`)).status()).toBe(200);
    expect((await at(`${notes}/out/map.html`)).headers()["content-security-policy"]).toBeUndefined();
    for (const path of [`${notes}/.secret.html`, `${notes}/../outside.html`, `${notes}/%2E%2E/outside.html`, "/etc/passwd", "/"]) {
      expect((await at(path)).status(), path).toBe(404);
    }
    const res = await request.get(`http://127.0.0.1:${htmlPort}${notes}/out/map.html`, { headers: { host: "evil.example" } });
    expect(res.status()).toBe(403);
  });

  // Guards against the file port answering other sites, as the API refuses them: any
  // site the reader visits could otherwise run a served .js or probe for a file.
  test("refuses other sites: a page elsewhere can't load or probe its files", async ({ page, request }) => {
    writeMap();
    const htmlPort = await freePort();
    const base = await serve("--run-html", "--html-port", String(htmlPort), join(dir, "notes"));
    const notes = realpathSync(join(dir, "notes")).split("/").map(encodeURIComponent).join("/");
    const dataJs = `http://127.0.0.1:${htmlPort}${notes}/out/data.js`;
    // localhost and 127.0.0.1 are different sites to the browser: the main page at localhost stands in for any other site.
    await page.goto(base.replace("127.0.0.1", "localhost"));
    const loaded = await page.evaluate(
      (src) =>
        new Promise((done) => {
          const s = document.createElement("script");
          s.src = src;
          s.onload = () => done((window as unknown as { DATA?: string }).DATA ?? "loaded");
          s.onerror = () => done("refused");
          document.head.append(s);
        }),
      dataJs,
    );
    expect(loaded).toBe("refused");
    // What a link from md-display's page (same site), or an address typed in (none), sends still works.
    for (const site of ["same-origin", "same-site", "none"]) {
      const res = await request.get(dataJs, { headers: { "sec-fetch-site": site } });
      expect(res.status(), site).toBe(200);
      expect(res.headers()["cross-origin-resource-policy"], site).toBe("same-site");
    }
  });

  // Guards against printing the address before the file port listens: whatever acts on
  // that line (a script, a session, these tests) must find both ports answering.
  test("the file port is listening once the address is printed", async () => {
    const htmlPort = await freePort();
    await serve("--run-html", "--html-port", String(htmlPort), join(dir, "notes"));
    await new Promise<void>((resolve, reject) => {
      const socket = connect(htmlPort, "127.0.0.1", () => {
        socket.end();
        resolve();
      });
      socket.on("error", reject);
    });
  });

  test("off by default: the link stays inert, and nothing listens on a file port", async ({ page }) => {
    writeMap();
    const base = await serve(join(dir, "notes"));
    await page.goto(base);
    await expect(page.getByText("the map", { exact: true })).not.toHaveAttribute("href");
    const info = await page.evaluate(async () => (await fetch("./api/server")).json());
    expect(info.html).toBeNull();
  });

  test("--html-port needs --run-html, and can't be the main port", async () => {
    await expect(serve("--html-port", "9999", join(dir, "notes"))).rejects.toThrow(/--html-port needs --run-html/);
    const port = String(await freePort()); // a later --port wins over the one serve() passes
    await expect(serve("--port", port, "--run-html", "--html-port", port, join(dir, "notes"))).rejects.toThrow(
      /--html-port must be .* not the main port/,
    );
  });
});
