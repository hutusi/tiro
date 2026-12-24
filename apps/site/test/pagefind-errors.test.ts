import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { patchPagefind, reportLostIndex } from "../scripts/pagefind-errors.ts";

/** What this uses of Pagefind, which is the real one: the version in the
 * lockfile, indexing a page of its own. */
interface Search {
  options(options: { basePath: string }): Promise<void>;
  init(): Promise<void>;
  search(term: string): Promise<{ results: unknown[] }>;
}

const PAGEFIND = fileURLToPath(
  new URL("../node_modules/.bin/pagefind", import.meta.url),
);
const PAGE = `<!doctype html><html lang="en"><body>
<main data-pagefind-body><h1>Lighthouse</h1><p>A keeper counts ships.</p></main>
</body></html>`;

let root: string;
let copies = 0;

/** A fresh copy of the index and its scripts, so that each search has a
 * Pagefind which has loaded nothing yet. */
function bundle({ patched }: { patched: boolean }): string {
  copies += 1;
  const dir = join(root, `copy-${copies}`);
  cpSync(join(root, "site/pagefind"), dir, { recursive: true });
  if (patched) patchPagefind(dir);
  return dir;
}

async function open(dir: string): Promise<Search> {
  const pagefind = (await import(join(dir, "pagefind.js"))) as Search;
  await pagefind.options({ basePath: pathToFileURL(`${dir}/`).href });
  await pagefind.init();
  return pagefind;
}

const loseIndex = (dir: string) =>
  rmSync(join(dir, "index"), { recursive: true });

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "tiro-pagefind-"));
  mkdirSync(join(root, "site"));
  writeFileSync(join(root, "site/index.html"), PAGE);
  const run = Bun.spawnSync([PAGEFIND, "--site", join(root, "site")]);
  expect(run.stderr.toString()).toBe("");
  expect(run.exitCode).toBe(0);
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("a search whose index file does not load", () => {
  test("fails, so the page can offer a retry", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      const dir = bundle({ patched: true });
      const pagefind = await open(dir);
      loseIndex(dir);
      await expect(pagefind.search("lighthouse")).rejects.toThrow();
      // And again: the file is still missing from what it searches.
      await expect(pagefind.search("lighthouse")).rejects.toThrow();
    } finally {
      logged.mockRestore();
    }
  });

  // The reason for the script. Once this fails, Pagefind reports it itself.
  test("finds nothing in Pagefind as it comes", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      const dir = bundle({ patched: false });
      const pagefind = await open(dir);
      loseIndex(dir);
      expect((await pagefind.search("lighthouse")).results).toEqual([]);
    } finally {
      logged.mockRestore();
    }
  });
});

test("a search that loads its file is answered as before", async () => {
  const pagefind = await open(bundle({ patched: true }));
  expect((await pagefind.search("lighthouse")).results).toHaveLength(1);
  expect((await pagefind.search("submarine")).results).toEqual([]);
});

test("the worker is changed as the page's own copy is", () => {
  const dir = bundle({ patched: true });
  const plain = join(root, "site/pagefind");
  const changed = readdirSync(plain).filter(
    (name) =>
      name.endsWith(".js") &&
      readFileSync(join(plain, name), "utf8") !==
        readFileSync(join(dir, name), "utf8"),
  );
  expect(changed.sort()).toEqual(["pagefind-worker.js", "pagefind.js"]);
});

test("a Pagefind that handles it some other way stops the build", () => {
  expect(() => reportLostIndex("nothing to change")).toThrow(/found 0/);
  // Run twice, too: the second time there is nothing left to change.
  const once = reportLostIndex(
    readFileSync(join(root, "site/pagefind/pagefind.js"), "utf8"),
  );
  expect(() => reportLostIndex(once)).toThrow(/found 0/);
});

test("the build runs it, after Pagefind has written its files", () => {
  const { scripts } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  ) as { scripts: Record<string, string> };
  expect(scripts.build).toEndWith(
    "pagefind --site dist && bun run scripts/pagefind-errors.ts",
  );
});
