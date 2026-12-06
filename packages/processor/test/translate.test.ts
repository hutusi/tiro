import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { splitBlocks } from "@tiro/shared";
import { createDeadline, DeadlineExceededError } from "../src/deadline.ts";
import {
  loadTranslationCache,
  TRANSLATION_CACHE_FILE,
} from "../src/llm/cache.ts";
import { type ChatFn, ChatHttpError } from "../src/llm/client.ts";
import { translateBlocks } from "../src/llm/translate.ts";
import { makeFakeChat } from "./helpers.ts";

const body = [
  "# A Heading",
  "",
  "First paragraph.",
  "",
  "```ts",
  "const untouched = true;",
  "```",
  "",
  "![only an image](./assets/x.png)",
  "",
  "Last paragraph.",
  "",
].join("\n");

const blocks = splitBlocks(body);

describe("translateBlocks", () => {
  test("translates via batching, copying verbatim blocks byte-identically", async () => {
    const seen: string[] = [];
    const chat = makeFakeChat({
      onRequest: (r) => seen.push(r.messages.at(-1)?.content ?? ""),
    });
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks,
    });
    expect(zh).not.toBeNull();
    const zhBlocks = splitBlocks(zh ?? "");
    expect(zhBlocks.map((b) => b.type)).toEqual(blocks.map((b) => b.type));
    expect(zhBlocks[0]?.text).toBe("# A Heading（中文）");
    expect(zhBlocks[1]?.text).toBe("中文：First paragraph.");
    expect(zhBlocks[2]?.text).toBe("```ts\nconst untouched = true;\n```");
    expect(zhBlocks[3]?.text).toBe("![only an image](./assets/x.png)");
    // Verbatim blocks (code, image-only paragraph) never reach the LLM.
    expect(seen.join("\n")).not.toContain("const untouched");
    expect(seen.join("\n")).not.toContain("only an image");
  });

  test("never sends math to the model and copies it byte-identically", async () => {
    const mathBody = [
      "Einstein's result.",
      "",
      "$$",
      "E = mc^2 \\qquad \\text{for } m \\in \\mathbb{R}",
      "$$",
      "",
      "$$F = ma$$",
      "",
      "Closing paragraph.",
      "",
    ].join("\n");
    const mathBlocks = splitBlocks(mathBody);
    // The lone `$$F = ma$$` line is a paragraph holding one inline-math node,
    // not a math block — the case a type check alone would miss.
    expect(mathBlocks.map((b) => b.type)).toEqual([
      "paragraph",
      "math",
      "paragraph",
      "paragraph",
    ]);

    const seen: string[] = [];
    const chat = makeFakeChat({
      onRequest: (r) => seen.push(r.messages.at(-1)?.content ?? ""),
    });
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks: mathBlocks,
    });
    expect(zh).not.toBeNull();
    const zhBlocks = splitBlocks(zh ?? "");
    expect(zhBlocks.map((b) => b.type)).toEqual(mathBlocks.map((b) => b.type));
    expect(zhBlocks[1]?.text).toBe(mathBlocks[1]?.text);
    expect(zhBlocks[2]?.text).toBe("$$F = ma$$");
    const sent = seen.join("\n");
    expect(sent).not.toContain("mc^2");
    expect(sent).not.toContain("F = ma");
    expect(sent).toContain("Einstein's result.");
  });

  test("falls back to per-block translation on repeated marker mismatch", async () => {
    let batchCalls = 0;
    const fallback = makeFakeChat();
    const chat: ChatFn = async (request) => {
      const user =
        request.messages.find((m) => m.role === "user")?.content ?? "";
      if (user.includes("<<<TIRO_BLOCK_")) {
        batchCalls += 1;
        return "garbage without any markers";
      }
      return fallback(request);
    };
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks,
    });
    expect(batchCalls).toBe(2);
    expect(zh).not.toBeNull();
    expect(splitBlocks(zh ?? "")[1]?.text).toBe("中文：First paragraph.");
  });

  test("repairs a block whose translation changed shape, keeping the rest", async () => {
    // A translation that splits one block into two used to reject the whole
    // article. Now that block alone reverts to the original — one untranslated
    // block instead of no translation at all.
    const chat: ChatFn = async (request) => {
      const user =
        request.messages.find((m) => m.role === "user")?.content ?? "";
      if (user.includes("<<<TIRO_BLOCK_")) {
        const matches = [...user.matchAll(/<<<TIRO_BLOCK_(\d+)>>>/g)];
        return matches
          .map((m) => `<<<TIRO_BLOCK_${m[1]}>>>\n翻译。\n\n多出来的一段。`)
          .join("\n");
      }
      return "翻译。\n\n多出来的一段。";
    };
    const logs: string[] = [];
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks,
      log: (m) => logs.push(m),
    });
    expect(zh).not.toBeNull();
    const out = splitBlocks(zh ?? "");
    expect(out.map((b) => b.text)).toEqual(blocks.map((b) => b.text));
    expect(logs.join("\n")).toContain("reverted to the original");
  });

  test("the alignment gate still refuses a body that only breaks once joined", async () => {
    // Per-block checks cannot see interactions between blocks. Two lists with
    // different bullets are two blocks; translations that normalise the bullet
    // each parse as one list alone, but merge into a single list when joined.
    // The gate stays as the backstop for that.
    const twoLists = splitBlocks("- alpha\n\n* beta");
    expect(twoLists.map((b) => b.type)).toEqual(["list", "list"]);
    const chat: ChatFn = async (request) => {
      const user =
        request.messages.find((m) => m.role === "user")?.content ?? "";
      if (user.includes("<<<TIRO_BLOCK_")) {
        const matches = [...user.matchAll(/<<<TIRO_BLOCK_(\d+)>>>/g)];
        return matches
          .map((m) => `<<<TIRO_BLOCK_${m[1]}>>>\n-   译文`)
          .join("\n");
      }
      return "-   译文";
    };
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks: twoLists,
    });
    expect(zh).toBeNull();
  });

  test("splits oversized inputs into multiple batches", async () => {
    let batchCalls = 0;
    const chat = makeFakeChat({
      onRequest: (r) => {
        if ((r.messages.at(-1)?.content ?? "").includes("<<<TIRO_BLOCK_"))
          batchCalls += 1;
      },
    });
    const longBlocks = splitBlocks(
      Array.from({ length: 6 }, (_, i) =>
        `Paragraph ${i} ${"words ".repeat(120)}`.trim(),
      ).join("\n\n"),
    );
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks: longBlocks,
      batchChars: 1500,
    });
    expect(zh).not.toBeNull();
    expect(batchCalls).toBeGreaterThan(1);
  });

  test("uses per-block mode when the source contains the sentinel", async () => {
    let sawBatch = false;
    const fallback = makeFakeChat();
    const chat: ChatFn = async (request) => {
      const user =
        request.messages.find((m) => m.role === "user")?.content ?? "";
      if (user.includes("<<<TIRO_BLOCK_0>>>")) sawBatch = true;
      return fallback(request);
    };
    const trickyBlocks = splitBlocks(
      "A paragraph quoting the literal marker <<<TIRO_BLOCK_0>>> inline.",
    );
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks: trickyBlocks,
    });
    expect(zh).not.toBeNull();
    expect(sawBatch).toBe(true); // per-block mode passes the raw block through
  });
});

const header = { target: "zh", model: "m" };

function cachePath(): string {
  return join(
    mkdtempSync(join(tmpdir(), "tiro-translate-")),
    TRANSLATION_CACHE_FILE,
  );
}

/** Six paragraphs, each its own batch under a tiny batchChars. */
const manyBlocks = splitBlocks(
  Array.from({ length: 6 }, (_, i) => `Paragraph ${i}.`).join("\n\n"),
);

describe("translateBlocks checkpointing", () => {
  test("reuses cached blocks and never re-sends them", async () => {
    const path = cachePath();
    const seeded = await loadTranslationCache(path, header);
    seeded.set("First paragraph.", "缓存的翻译。");
    await seeded.flush();

    const seen: string[] = [];
    const chat = makeFakeChat({
      onRequest: (r) => seen.push(r.messages.at(-1)?.content ?? ""),
    });
    const cache = await loadTranslationCache(path, header);
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks,
      cache,
    });

    expect(zh).not.toBeNull();
    expect(splitBlocks(zh ?? "")[1]?.text).toBe("缓存的翻译。");
    expect(seen.join("\n")).not.toContain("First paragraph.");
  });

  test("keeps the checkpoint after translating — the caller owns dropping it", async () => {
    // Deliberate: zh.md and index.md are still unwritten at this point, and a
    // kill in that window would lose every translated block while leaving the
    // article pending. The pipeline drops it once index.md lands; see the
    // run-budget suite in pipeline.test.ts for the other half.
    const path = cachePath();
    const cache = await loadTranslationCache(path, header);
    const zh = await translateBlocks({
      chat: makeFakeChat(),
      model: "m",
      targetLang: "zh",
      blocks,
      cache,
    });
    expect(zh).not.toBeNull();
    expect(existsSync(path)).toBe(true);
  });

  test("keeps the checkpoint on misalignment too", async () => {
    // Uses the join-merge case, since a per-block shape change is now repaired
    // rather than fatal.
    const chat: ChatFn = async () => "-   译文";
    const path = cachePath();
    const cache = await loadTranslationCache(path, header);
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks("- alpha\n\n* beta"),
      cache,
    });
    expect(zh).toBeNull();
    // The pipeline still writes index.md on this path (marking
    // translation_failed) and clears it there, so the misaligned blocks are
    // not resumed and the failure cannot become permanent.
    expect(existsSync(path)).toBe(true);
  });

  test("stops on the run budget and leaves finished batches on disk", async () => {
    let clock = 0;
    // Budget for roughly two calls; each call bills 60ms.
    const deadline = createDeadline(100, () => clock);
    let calls = 0;
    const fake = makeFakeChat();
    const chat: ChatFn = async (request) => {
      calls += 1;
      clock += 60;
      return fake(request);
    };

    const path = cachePath();
    const cache = await loadTranslationCache(path, header);
    await expect(
      translateBlocks({
        chat,
        model: "m",
        targetLang: "zh",
        blocks: manyBlocks,
        batchChars: 1,
        cache,
        deadline,
      }),
    ).rejects.toThrow(DeadlineExceededError);

    // It stopped early rather than grinding through all six blocks...
    expect(calls).toBeLessThan(manyBlocks.length);
    // ...and the work it did do survived, which is the whole point.
    const resumed = await loadTranslationCache(path, header);
    expect(resumed.restored).toBe(calls);
    expect(resumed.get("Paragraph 0.")).toBe("中文：Paragraph 0.");
  });

  test("a second run resumes and finishes what the budget cut short", async () => {
    const path = cachePath();
    let clock = 0;
    const stingy = createDeadline(100, () => clock);
    const billing: ChatFn = async (request) => {
      clock += 60;
      return makeFakeChat()(request);
    };
    await expect(
      translateBlocks({
        chat: billing,
        model: "m",
        targetLang: "zh",
        blocks: manyBlocks,
        batchChars: 1,
        cache: await loadTranslationCache(path, header),
        deadline: stingy,
      }),
    ).rejects.toThrow(DeadlineExceededError);
    const firstRun = (await loadTranslationCache(path, header)).restored;
    expect(firstRun).toBeGreaterThan(0);

    // Second run, generous budget: only the blocks the first run missed are
    // sent, and the article completes.
    let sent = 0;
    const chat = makeFakeChat({ onRequest: () => (sent += 1) });
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks: manyBlocks,
      batchChars: 1,
      cache: await loadTranslationCache(path, header),
    });
    expect(zh).not.toBeNull();
    expect(sent).toBe(manyBlocks.length - firstRun);
    expect(splitBlocks(zh ?? "")).toHaveLength(manyBlocks.length);
  });
  test("a checkpoint with a non-string entry translates from scratch, not crashes", async () => {
    // End of the path the cache-level guard closes: before it, this threw
    // TypeError out of the join below, which left the article pending and
    // re-threw from the same file on every later run.
    const path = cachePath();
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        target: "zh",
        model: "m",
        blocks: { [`${"a".repeat(64)}`]: 42 },
      }),
    );
    const zh = await translateBlocks({
      chat: makeFakeChat(),
      model: "m",
      targetLang: "zh",
      blocks,
      cache: await loadTranslationCache(path, header),
    });
    expect(zh).not.toBeNull();
    expect(splitBlocks(zh ?? "")[1]?.text).toBe("中文：First paragraph.");
  });
  test("refuses to call it a deferral when nothing could be checkpointed", async () => {
    // The budget stop is the moment the run starts depending on the checkpoint.
    // Reporting an orderly "resuming next run" with nothing on disk would have
    // the next run repeat these same batches, and the one after that, while the
    // log showed steady progress.
    const path = cachePath();
    mkdirSync(join(`${path}.tmp`, "wedged"), { recursive: true });

    let clock = 0;
    const deadline = createDeadline(100, () => clock);
    const chat: ChatFn = async (request) => {
      clock += 60;
      return makeFakeChat()(request);
    };

    const error = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks: manyBlocks,
      batchChars: 1,
      cache: await loadTranslationCache(path, header),
      deadline,
    }).catch((e) => e);

    // A hard fault, not a budget deferral: the pipeline books the former as an
    // error and never claims the article will resume.
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(DeadlineExceededError);
    expect(String(error)).toContain("cannot resume");
    expect(String(error)).toContain("checkpoint could not be written");
  });

  test("an article that finishes in one run does not care that writes failed", async () => {
    // The other half of the rule: a checkpoint is only load-bearing for work
    // that has to survive the run. This article never reads it back, so an
    // unwritable path must not fail it.
    const path = cachePath();
    mkdirSync(join(`${path}.tmp`, "wedged"), { recursive: true });
    const zh = await translateBlocks({
      chat: makeFakeChat(),
      model: "m",
      targetLang: "zh",
      blocks,
      cache: await loadTranslationCache(path, header),
    });
    expect(zh).not.toBeNull();
    expect(splitBlocks(zh ?? "")[1]?.text).toBe("中文：First paragraph.");
  });
  test("a deadline that expires inside a call is caught by the same guard", async () => {
    // The hole: the pre-call check knew about the failed write, but a budget
    // that runs out *during* a request raises DeadlineExceededError from the
    // chat client and used to sail straight past. The pipeline then reported a
    // resumable skip and "checkpoint saved" with nothing on disk. Two places
    // were answering one question and only one of them had the facts.
    const path = cachePath();
    mkdirSync(join(`${path}.tmp`, "wedged"), { recursive: true });

    let calls = 0;
    const healthy = makeFakeChat();
    const chat: ChatFn = async (request) => {
      calls += 1;
      // First batch lands, so a flush is attempted and fails; the next request
      // dies in flight, exactly as a clamped request does at the budget edge.
      if (calls > 1) {
        throw new DeadlineExceededError("a chat completions request", -1);
      }
      return healthy(request);
    };

    const error = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks: manyBlocks,
      batchChars: 1,
      cache: await loadTranslationCache(path, header),
      // Deliberately unexpired: only the in-flight path can be what converts.
    }).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(DeadlineExceededError);
    expect(String(error)).toContain("cannot resume");
    // The original still names the batch that was reached.
    expect((error as Error).cause).toBeInstanceOf(DeadlineExceededError);
  });

  test("an in-flight deadline with a healthy checkpoint stays a deferral", async () => {
    // No over-conversion: with work actually persisted, this is the ordinary
    // resumable stop and must keep its type so the pipeline defers rather than
    // reporting a fault.
    const path = cachePath();
    let calls = 0;
    const healthy = makeFakeChat();
    const chat: ChatFn = async (request) => {
      calls += 1;
      if (calls > 1) {
        throw new DeadlineExceededError("a chat completions request", -1);
      }
      return healthy(request);
    };

    const error = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks: manyBlocks,
      batchChars: 1,
      cache: await loadTranslationCache(path, header),
    }).catch((e) => e);

    expect(error).toBeInstanceOf(DeadlineExceededError);
    expect(existsSync(path)).toBe(true); // and there really is progress saved
  });
});

describe("translateBlocks fidelity", () => {
  test("an indented code block survives byte-identically", async () => {
    // Regression: the join used to trim every block, including ones never sent
    // anywhere. That strips the four-space indent off an indented code block,
    // which re-parses as a paragraph and fails the alignment gate — so a real
    // article lost its whole translation over a block nothing had touched.
    const source = [
      "A paragraph.",
      "",
      "    ![](./assets/cad4b351ef84.avif)",
      "",
      "Another paragraph.",
    ].join("\n");
    const src = splitBlocks(source);
    expect(src[1]?.type).toBe("code"); // indented, not fenced

    const zh = await translateBlocks({
      chat: makeFakeChat(),
      model: "m",
      targetLang: "zh",
      blocks: src,
    });
    expect(zh).not.toBeNull();
    const out = splitBlocks(zh ?? "");
    expect(out.map((b) => b.type)).toEqual(src.map((b) => b.type));
    expect(out[1]?.text).toBe(src[1]?.text); // indent intact
  });

  test("a batch that fails in transport falls back to per-block", async () => {
    // One slow or oversized batch used to end the article, and with the
    // checkpoint resuming at that same batch it would end every later run too.
    let batchAttempts = 0;
    const fallback = makeFakeChat();
    const chat: ChatFn = async (request) => {
      const user =
        request.messages.find((m) => m.role === "user")?.content ?? "";
      if (user.includes("<<<TIRO_BLOCK_")) {
        batchAttempts += 1;
        throw new Error("HTTP 502 from the provider");
      }
      return fallback(request);
    };
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks,
    });
    expect(batchAttempts).toBeGreaterThan(0);
    expect(zh).not.toBeNull();
    expect(splitBlocks(zh ?? "")[1]?.text).toBe("中文：First paragraph.");
  });

  test("a block the provider's moderation refuses keeps its original", async () => {
    // DashScope refused one paragraph of an Atlantic piece on Taiwan on every
    // run: the batch fell back to per-block, the refused block threw, and the
    // article failed for good, on any host the same provider serves.
    const refusal = () =>
      new ChatHttpError(
        400,
        '{"error":{"message":"Input data may contain inappropriate content.","code":"data_inspection_failed"}}',
      );
    const fallback = makeFakeChat();
    const chat: ChatFn = async (request) => {
      const user =
        request.messages.find((m) => m.role === "user")?.content ?? "";
      if (user.includes("Last paragraph.")) throw refusal();
      return fallback(request);
    };
    const lines: string[] = [];
    const cache = await loadTranslationCache(cachePath(), header);
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks,
      cache,
      log: (line) => lines.push(line),
    });

    expect(zh).not.toBeNull();
    const out = splitBlocks(zh ?? "");
    expect(out).toHaveLength(blocks.length);
    expect(out[1]?.text).toBe("中文：First paragraph.");
    expect(out.at(-1)?.text).toBe("Last paragraph.");
    // Only real translations are checkpointed, so a forced run asks again.
    expect(cache.get("First paragraph.")).toBe("中文：First paragraph.");
    expect(cache.get("Last paragraph.")).toBeUndefined();
    expect(lines).toContain(
      "1 block(s) kept untranslated: the provider's content moderation refused them",
    );
  });

  test("any other 400 on a block still fails the article", async () => {
    // A malformed request is refused for every block alike; keeping each one's
    // original would publish an untranslated article as translated.
    const fallback = makeFakeChat();
    const chat: ChatFn = async (request) => {
      const user =
        request.messages.find((m) => m.role === "user")?.content ?? "";
      if (user.includes("Last paragraph."))
        throw new ChatHttpError(400, "InvalidParameter");
      return fallback(request);
    };
    await expect(
      translateBlocks({ chat, model: "m", targetLang: "zh", blocks }),
    ).rejects.toThrow(ChatHttpError);
  });

  test("budget exhaustion is not retried block by block", async () => {
    // The fallback must not apply to a deferral: retrying per-block would
    // spend budget the run has already run out of.
    const chat: ChatFn = async () => {
      throw new DeadlineExceededError("a chat completions request", -1);
    };
    await expect(
      translateBlocks({ chat, model: "m", targetLang: "zh", blocks }),
    ).rejects.toThrow(DeadlineExceededError);
  });

  test("a block too large to send is kept untranslated rather than blocking", async () => {
    // A single top-level block is never split — it is the unit alignment is
    // built on — so an oversized one would be sent alone and never succeed.
    // A 47K-char arXiv bibliography is the real case.
    const huge = Array.from(
      { length: 400 },
      (_, i) => `-   Reference ${i}`,
    ).join("\n");
    const src = splitBlocks(`Intro paragraph.\n\n${huge}\n\nOutro paragraph.`);
    const seen: string[] = [];
    const zh = await translateBlocks({
      chat: makeFakeChat({
        onRequest: (r) => seen.push(r.messages.at(-1)?.content ?? ""),
      }),
      model: "m",
      targetLang: "zh",
      blocks: src,
      maxBlockChars: 2_000,
    });

    expect(zh).not.toBeNull();
    const out = splitBlocks(zh ?? "");
    expect(out.map((b) => b.type)).toEqual(src.map((b) => b.type));
    // Passed through exactly, and never sent.
    expect(out[1]?.text).toBe(src[1]?.text);
    expect(seen.join("\n")).not.toContain("Reference 399");
    // The surrounding blocks still translate.
    expect(out[0]?.text).toBe("中文：Intro paragraph.");
  });
});

describe("inline math through translation", () => {
  const mathBlocks = splitBlocks("The variance $d_k$ grows as $O(n^2)$ here.");

  test("never shows the model the LaTeX, and puts it back verbatim", () => {
    return (async () => {
      const seen: string[] = [];
      const zh = await translateBlocks({
        chat: makeFakeChat({
          onRequest: (r) => seen.push(r.messages.at(-1)?.content ?? ""),
        }),
        model: "m",
        targetLang: "zh",
        blocks: mathBlocks,
        singleDollarMath: true,
      });
      const sent = seen.join("\n");
      expect(sent).not.toContain("d_k");
      expect(sent).not.toContain("O(n^2)");
      expect(sent).toContain("TIROMATH0");
      expect(zh).toContain("$d_k$");
      expect(zh).toContain("$O(n^2)$");
    })();
  });

  test("reverts the block when the model mangles a formula", async () => {
    // The exact case a reviewer reproduced: $E=mc^2$ came back as $E=mc^3$,
    // passed alignment because the block was still a paragraph, and published.
    const blocks = splitBlocks("Einstein showed $E=mc^2$ holds.");
    const chat: ChatFn = async (request) => {
      const user = request.messages.at(-1)?.content ?? "";
      const marker = user.match(/<<<TIRO_BLOCK_\d+>>>/)?.[0] ?? "";
      // A model that ignored the mask and wrote its own formula.
      return `${marker}\n爱因斯坦证明 $E=mc^3$ 成立。`;
    };
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks,
      singleDollarMath: true,
    });
    expect(zh).not.toContain("mc^3");
    expect(zh?.trim()).toBe("Einstein showed $E=mc^2$ holds.");
  });

  test("reverts when the model unescapes a literal dollar into a formula", async () => {
    const blocks = splitBlocks("It costs \\$5 to \\$10 with $x$ users.");
    const chat: ChatFn = async (request) => {
      const user = request.messages.at(-1)?.content ?? "";
      const marker = user.match(/<<<TIRO_BLOCK_\d+>>>/)?.[0] ?? "";
      return `${marker}\n费用为 $5 到 $10，有 TIROMATH0 位用户。`;
    };
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks,
      singleDollarMath: true,
    });
    expect(zh?.trim()).toBe("It costs \\$5 to \\$10 with $x$ users.");
  });

  test("leaves prose dollars alone when the article did not declare math", async () => {
    // singleDollarMath off: "$5 to $" is not a formula, so nothing is masked
    // and the price paragraph translates normally.
    const seen: string[] = [];
    const zh = await translateBlocks({
      chat: makeFakeChat({
        onRequest: (r) => seen.push(r.messages.at(-1)?.content ?? ""),
      }),
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks("The API costs $5 to $10 per month."),
      singleDollarMath: false,
    });
    expect(seen.join("\n")).not.toContain("TIROMATH");
    expect(zh).toContain("中文");
  });
});

describe("token substitution", () => {
  /** A model that translates the prose and leaves every token untouched. */
  const echoTokens: ChatFn = async (request) => {
    const user = request.messages.at(-1)?.content ?? "";
    return user.replace(
      /(<<<TIRO_BLOCK_\d+>>>\n)([\s\S]*?)(?=<<<TIRO_BLOCK_|$)/g,
      (_m, marker, body) => `${marker}译:${body}`,
    );
  };

  test("survives more than ten formulas in one block", async () => {
    // TIROMATH1 is a prefix of TIROMATH10 unless the tokens are padded, so the
    // uniqueness check saw a duplicate and reverted the whole paragraph.
    const formulas = Array.from({ length: 11 }, (_, i) => `$x_{${i}}$`);
    const text = `Given ${formulas.join(" and ")} we conclude.`;
    const zh = await translateBlocks({
      chat: echoTokens,
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks(text),
      singleDollarMath: true,
    });
    // The fake answers "译:"; the translation pass writes that colon full-width.
    expect(zh).toContain("译：");
    for (const formula of formulas) expect(zh).toContain(formula);
  });

  test("restores formulas containing replacement syntax literally", async () => {
    // $$, $&, $` and $' are all String.replace syntax and all occur in LaTeX.
    for (const formula of ["$$O(n)$$", "$a$&$b$", "$x`y$"]) {
      const zh = await translateBlocks({
        chat: echoTokens,
        model: "m",
        targetLang: "zh",
        blocks: splitBlocks(`Given ${formula} we conclude.`),
        singleDollarMath: true,
      });
      expect(zh).toContain(formula);
      expect(zh).not.toContain("TIROMATH");
    }
  });

  test("masks display math nested in a list", async () => {
    // The block is a `list`, so it is not verbatim; without the walker seeing
    // one level down, the formula went to the model raw.
    const seen: string[] = [];
    const source = "- First item\n\n  $$\n  E=mc^2\n  $$\n\n- Second item";
    const zh = await translateBlocks({
      chat: async (request) => {
        seen.push(request.messages.at(-1)?.content ?? "");
        return echoTokens(request);
      },
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks(source),
      singleDollarMath: true,
    });
    expect(seen.join("\n")).not.toContain("E=mc^2");
    expect(seen.join("\n")).toContain("TIROMATH0000");
    expect(zh).toContain("$$\n  E=mc^2\n  $$");
    expect(splitBlocks(zh ?? "").map((b) => b.type)).toEqual(["list"]);
  });
});

describe("code nested in a block", () => {
  // One Hacker News comment (ADR 0038): a blockquote whose code travels with
  // the prose around it, where the top-level verbatim rule cannot reach.
  const source = [
    "> **alice** · [2026-10-01](https://news.ycombinator.com/item?id=2)",
    ">",
    "> Look:",
    ">",
    "> ```js",
    "> const answer = 42; // the answer",
    "> ```",
  ].join("\n");

  /** A model that translates the one line of prose and copies the rest. */
  const translateLook: ChatFn = async (request) =>
    (request.messages.at(-1)?.content ?? "").replace("Look:", "看：");

  test("never shows the model the code, and puts it back verbatim", async () => {
    const seen: string[] = [];
    const zh = await translateBlocks({
      chat: async (request) => {
        seen.push(request.messages.at(-1)?.content ?? "");
        return translateLook(request);
      },
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks(source),
    });
    const sent = seen.join("\n");
    expect(sent).not.toContain("const answer");
    expect(sent).toContain("> TIROCODE0000");
    expect(zh?.trim()).toBe(source.replace("Look:", "看："));
    expect(splitBlocks(zh ?? "").map((b) => b.type)).toEqual(["blockquote"]);
  });

  test("reverts the block when the model writes the code itself", async () => {
    // The reviewer's reproduction: `42` came back as `99`, and alignment
    // passed because the block was still a blockquote.
    const chat: ChatFn = async (request) => {
      const user = request.messages.at(-1)?.content ?? "";
      const marker = user.match(/<<<TIRO_BLOCK_\d+>>>/)?.[0] ?? "";
      return `${marker}\n${source.replace("Look:", "看：").replace("42", "99")}`;
    };
    const zh = await translateBlocks({
      chat,
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks(source),
    });
    expect(zh?.trim()).toBe(source);
  });

  test("reverts a checkpointed translation whose code was rewritten", async () => {
    // Written before code was masked: resumed as-is, it would publish the
    // model's version of the program.
    const path = cachePath();
    const seeded = await loadTranslationCache(path, header);
    seeded.set(source, source.replace("Look:", "看：").replace("42", "99"));
    await seeded.flush();
    const zh = await translateBlocks({
      chat: async () => {
        throw new Error("a checkpointed block is never re-sent");
      },
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks(source),
      cache: await loadTranslationCache(path, header),
    });
    expect(zh?.trim()).toBe(source);
  });

  test("masks code that follows an unclosed $$ in the same block", async () => {
    // The reviewer's second reproduction: `$$` in prose swallowed the rest of
    // the quote as math, the walk saw no code, and `42` came back as `99`.
    const pid = [
      "> **bob** · [2026-10-01](https://news.ycombinator.com/item?id=3)",
      ">",
      "> $$ is the shell PID. Look:",
      ">",
      "> ```sh",
      "> answer=42",
      "> ```",
    ].join("\n");
    const seen: string[] = [];
    const zh = await translateBlocks({
      chat: async (request) => {
        const user = request.messages.at(-1)?.content ?? "";
        seen.push(user);
        return user.replace("Look:", "看：").replace("42", "99");
      },
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks(pid),
    });
    expect(seen.join("\n")).not.toContain("answer=42");
    expect(zh?.trim()).toBe(pid.replace("Look:", "看："));
  });

  test("still translates the prose after that code in a list item", async () => {
    // Masking the fence must not take the rest of the item with it: a
    // four-space list continuation, re-read out of its list, is indented code.
    const item = [
      "-   $$ is the shell PID.",
      "    ",
      "    ```",
      "    echo $$",
      "    ```",
      "    ",
      "    More prose.",
    ].join("\n");
    const seen: string[] = [];
    const zh = await translateBlocks({
      chat: async (request) => {
        const user = request.messages.at(-1)?.content ?? "";
        seen.push(user);
        return user.replace("More prose.", "更多文字。");
      },
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks(item),
    });
    const sent = seen.join("\n");
    expect(sent).toContain("More prose.");
    expect(sent).not.toContain("echo $$");
    expect(zh?.trim()).toBe(item.replace("More prose.", "更多文字。"));
  });

  test("leaves a block alone whose prose already holds a code token", async () => {
    const odd = "- Mentions TIROCODE0000 in prose\n\n  ```\n  x = 1\n  ```";
    const seen: string[] = [];
    await translateBlocks({
      chat: async (request) => {
        seen.push(request.messages.at(-1)?.content ?? "");
        return request.messages.at(-1)?.content ?? "";
      },
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks(odd),
    });
    // Unmasked rather than masked wrongly: the code goes out as it is.
    expect(seen.join("\n")).toContain("x = 1");
  });
});

describe("emphasis the model mirrors from the source", () => {
  /** Answers every marker with the same Chinese sentence, `_` delimiters and
   * all — which is what a model does when the block it was given used them. */
  const underscoreChat: ChatFn = async (request) => {
    const user = request.messages.find((m) => m.role === "user")?.content ?? "";
    const markers = [...user.matchAll(/<<<TIRO_BLOCK_(\d+)>>>/g)];
    if (markers.length === 0) return "细节_真的_很重要。";
    return markers
      .map((m) => `<<<TIRO_BLOCK_${m[1]}>>>\n细节_真的_很重要。`)
      .join("\n");
  };

  test("is repaired on the way out of an older checkpoint too", async () => {
    // A checkpoint written before the repair existed holds `_强调_`, and a
    // resumed run never sends those blocks anywhere — so reusing one verbatim
    // would publish the defect the repair had already been run to remove.
    const path = cachePath();
    const seeded = await loadTranslationCache(path, header);
    seeded.set("Detail really matters.", "细节_真的_很重要。");
    await seeded.flush();

    const cache = await loadTranslationCache(path, header);
    const zh = await translateBlocks({
      chat: () => {
        throw new Error("a cached block must not be re-sent");
      },
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks("Detail really matters.\n"),
      cache,
    });

    expect(zh).toBe("细节*真的*很重要。\n");
  });

  test("is repaired in zh.md and in the checkpoint alike", async () => {
    const path = cachePath();
    const cache = await loadTranslationCache(path, header);
    const zh = await translateBlocks({
      chat: underscoreChat,
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks("Detail really matters.\n"),
      cache,
    });

    expect(zh).toBe("细节*真的*很重要。\n");
    // The checkpoint too, or a resumed or --force run writes the defect back
    // after the article has been repaired.
    await cache.flush();
    const stored = (await Bun.file(path).json()) as {
      blocks: Record<string, string>;
    };
    expect(Object.values(stored.blocks)).toEqual(["细节*真的*很重要。"]);
  });
});

describe("half-width punctuation in the translation", () => {
  test("is written full-width in zh.md and in the checkpoint", async () => {
    const path = cachePath();
    const cache = await loadTranslationCache(path, header);
    const zh = await translateBlocks({
      chat: async (request) => {
        const user =
          request.messages.find((m) => m.role === "user")?.content ?? "";
        const markers = [...user.matchAll(/<<<TIRO_BLOCK_(\d+)>>>/g)];
        const answer = "审视这些感受,而是埋头苦干: 见 `a,b`。";
        if (markers.length === 0) return answer;
        return markers
          .map((m) => `<<<TIRO_BLOCK_${m[1]}>>>\n${answer}`)
          .join("\n");
      },
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks("Look at these feelings, see `a,b`.\n"),
      cache,
    });

    // The code span is the source's and keeps its comma.
    expect(zh).toBe("审视这些感受，而是埋头苦干：见 `a,b`。\n");
    await cache.flush();
    const stored = (await Bun.file(path).json()) as {
      blocks: Record<string, string>;
    };
    expect(Object.values(stored.blocks)).toEqual([
      "审视这些感受，而是埋头苦干：见 `a,b`。",
    ]);
  });

  test("is repaired on the way out of an older checkpoint too", async () => {
    const path = cachePath();
    const seeded = await loadTranslationCache(path, header);
    seeded.set("Look at these feelings.", "审视这些感受,而是埋头苦干。");
    await seeded.flush();

    const cache = await loadTranslationCache(path, header);
    const zh = await translateBlocks({
      chat: () => {
        throw new Error("a cached block must not be re-sent");
      },
      model: "m",
      targetLang: "zh",
      blocks: splitBlocks("Look at these feelings.\n"),
      cache,
    });

    expect(zh).toBe("审视这些感受，而是埋头苦干。\n");
  });
});
