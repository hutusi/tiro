import { describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { articleEntries, siteEntries } from "../src/vault-walk.ts";

const fixtureVault = join(import.meta.dir, "../../../fixtures/vault");

function emptyVault(): string {
  const dir = mkdtempSync(join(tmpdir(), "tiro-walk-"));
  mkdirSync(join(dir, "articles"));
  return dir;
}

function put(vault: string, path: string, text = "not frontmatter") {
  mkdirSync(join(vault, path, ".."), { recursive: true });
  writeFileSync(join(vault, path), text);
}

describe("articleEntries", () => {
  test("lists articles in slug order, whatever order they were made in", () => {
    const vault = emptyVault();
    for (const slug of ["b-22222222", "c-33333333", "a-11111111"]) {
      put(vault, `articles/${slug}/index.md`);
    }
    expect(articleEntries(vault).map((entry) => entry.slug)).toEqual([
      "a-11111111",
      "b-22222222",
      "c-33333333",
    ]);
  });

  test("takes one level only, and only a folder holding an index.md", () => {
    const vault = emptyVault();
    put(vault, "articles/a-11111111/index.md");
    put(vault, "articles/index.md");
    put(vault, "articles/b-22222222/zh.md");
    put(vault, "articles/2026/c-33333333/index.md");
    expect(articleEntries(vault).map((entry) => entry.slug)).toEqual([
      "a-11111111",
    ]);
  });

  test("throws without articles/, which is a wrong path and not an empty vault", () => {
    const vault = emptyVault();
    expect(articleEntries(vault)).toEqual([]);
    rmSync(join(vault, "articles"), { recursive: true });
    expect(() => articleEntries(vault)).toThrow();
  });

  test("lists a file that does not parse, and throws only when it is read", async () => {
    const vault = emptyVault();
    put(vault, "articles/a-11111111/index.md");
    const [entry] = articleEntries(vault);
    expect(entry?.indexAbs).toBe(`${vault}/articles/a-11111111/index.md`);
    expect(entry?.dirAbs).toBe(`${vault}/articles/a-11111111`);
    await expect(entry?.read()).rejects.toThrow();
  });
});

describe("siteEntries", () => {
  test("names each site sites/<slug>, so it cannot be taken for the article", async () => {
    const vault = emptyVault();
    cpSync(join(fixtureVault, "sites"), join(vault, "sites"), {
      recursive: true,
    });
    const entries = siteEntries(vault);
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry.ref).toBe(`sites/${entry.slug}`);
      expect((await entry.read()).frontmatter.url).toStartWith("http");
    }
  });

  test("no sites/ is no sites", () => {
    expect(siteEntries(emptyVault())).toEqual([]);
  });

  test("a sites/ that cannot be listed throws, rather than reading as none", () => {
    const file = emptyVault();
    put(file, "sites", "a file where the directory should be");
    expect(() => siteEntries(file)).toThrow("ENOTDIR");

    // `existsSync` calls this one missing.
    const loop = emptyVault();
    symlinkSync("sites", join(loop, "sites"));
    expect(() => siteEntries(loop)).toThrow("ELOOP");
  });
});
