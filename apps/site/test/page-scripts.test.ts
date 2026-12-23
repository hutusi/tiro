import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { shipsInPage } from "../src/lib/page-scripts.ts";

test("a page's own script is inlined, by the name Astro builds it under", () => {
  expect(
    shipsInPage(
      "_astro/search.astro_astro_type_script_index_0_lang.Cx-AI9Ev.js",
    ),
  ).toBe(true);
});

test("everything else keeps the default", () => {
  for (const file of [
    "_astro/Base.Dk3v.css",
    "_astro/chunk.Dk3v.js",
    "/repo/node_modules/@fontsource/spectral/files/spectral.woff2",
    "/repo/apps/site/src/pages/search.astro",
  ]) {
    expect(shipsInPage(file)).toBeUndefined();
  }
});

// Vite wraps an `import()` in a bundled script, with a name it fills in after
// Astro has copied the script into the page: there it throws. Nothing but a
// browser sees that, so what is held to here is the source.
test("no page's bundled script has an import() of its own", () => {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const pages = readdirSync(src, { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".astro"),
  );
  const bundled = pages.flatMap((file) =>
    [
      ...readFileSync(`${src}${file}`, "utf8").matchAll(
        /^<script>\n([\s\S]*?)^<\/script>/gm,
      ),
    ].map(([, body = ""]) => ({ file, body })),
  );
  expect(bundled.map(({ file }) => file)).toContain("pages/search.astro");
  expect(bundled.filter(({ body }) => /\bimport\s*\(/.test(body))).toEqual([]);
});
