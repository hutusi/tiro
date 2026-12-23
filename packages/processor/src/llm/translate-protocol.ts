/** How blocks travel to the model and back: several to a request between
 * marker lines, or one on its own. What to send, and what to make of the
 * answers, is `translate.ts`. */

import type { Block } from "@tiro/shared";
import type { ChatFn } from "./client.ts";

export const MARKER = "TIRO_BLOCK";

export interface Todo {
  block: Block;
  index: number;
  /** `block.text` with each formula replaced by a token — what gets sent. */
  masked: string;
  /** The formulas, in the order their tokens appear. */
  formulas: string[];
  /** Code blocks nested inside this one, hidden the same way. */
  code: string[];
}

export function packBatches(
  todo: readonly Todo[],
  batchChars: number,
): Todo[][] {
  const batches: Todo[][] = [];
  let current: Todo[] = [];
  let size = 0;
  for (const item of todo) {
    if (current.length > 0 && size + item.masked.length > batchChars) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(item);
    size += item.masked.length;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function batchSystemPrompt(targetLang: string): string {
  return [
    `You translate markdown blocks into the language "${targetLang}".`,
    "Rules:",
    "- Translate each block independently; never merge, split, reorder, or drop blocks.",
    "- Preserve markdown structure: a heading stays a heading of the same level, a list stays a list with the same items, a table keeps its rows and columns.",
    "- Keep inline code spans, URLs, proper nouns, and LaTeX math ($...$ or $$...$$) unchanged, including every backslash and brace.",
    "- Reproduce each block's marker line exactly as given, followed by that block's translation.",
    "- Output nothing before the first marker and nothing after the last block's translation.",
  ].join("\n");
}

export async function translateBatch(
  chat: ChatFn,
  model: string,
  targetLang: string,
  batch: readonly Todo[],
  log: (message: string) => void,
): Promise<(string | undefined)[] | null> {
  const input = batch
    .map((item, i) => `<<<${MARKER}_${i}>>>\n${item.masked}`)
    .join("\n");
  const messages = [
    { role: "system" as const, content: batchSystemPrompt(targetLang) },
    { role: "user" as const, content: input },
  ];

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const raw = await chat({ model, messages });
    const parsed = parseBatchResponse(raw, batch.length);
    if (parsed !== null) return parsed;
    log(`batch marker mismatch (attempt ${attempt})`);
  }
  return null; // caller falls back to per-block translation
}

function parseBatchResponse(
  raw: string,
  expected: number,
): (string | undefined)[] | null {
  const re = new RegExp(`<<<${MARKER}_(\\d+)>>>\\n?`, "g");
  const parts: (string | undefined)[] = new Array(expected).fill(undefined);
  const matches = [...raw.matchAll(re)];
  if (matches.length !== expected) return null;
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    const next = matches[i + 1];
    if (match?.index === undefined) return null;
    const idx = Number(match[1]);
    if (idx !== i || idx >= expected) return null;
    const start = match.index + match[0].length;
    const end = next?.index ?? raw.length;
    parts[idx] = raw.slice(start, end).trim();
  }
  return parts.every((p) => p !== undefined && p !== "") ? parts : null;
}

export async function translateSingle(
  chat: ChatFn,
  model: string,
  targetLang: string,
  blockText: string,
): Promise<string> {
  const system = [
    `You translate one markdown block into the language "${targetLang}".`,
    "Preserve the markdown structure and keep inline code spans, URLs, proper nouns, and LaTeX math ($...$ or $$...$$) unchanged, including every backslash and brace.",
    "Respond with the translated block only — no commentary, no fences.",
  ].join("\n");
  const raw = await chat({
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: blockText },
    ],
  });
  return raw.trim();
}
