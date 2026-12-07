import { describe, expect, test } from "bun:test";
import { linkPath } from "../src/lib/nav.ts";

describe("linkPath", () => {
  test("decodes a non-ASCII path to the characters its links use", () => {
    const { pathname } = new URL("https://tiro.example/categories/科技/");
    expect(pathname).toBe("/categories/%E7%A7%91%E6%8A%80/");
    expect(linkPath(pathname)).toBe("/categories/科技/");
  });

  test("leaves an ASCII path, an encoded slash and a bad escape alone", () => {
    expect(linkPath("/tags/ai/")).toBe("/tags/ai/");
    expect(linkPath("/tags/a%2Fb/")).toBe("/tags/a%2Fb/");
    expect(linkPath("/tags/%E7/")).toBe("/tags/%E7/");
  });
});
