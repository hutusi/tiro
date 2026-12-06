import { describe, expect, test } from "bun:test";
import {
  fullWidthProse,
  fullWidthPunctuation,
} from "../src/llm/punctuation.ts";

describe("fullWidthPunctuation", () => {
  test("changes a mark that ends a Chinese word, and the space after it", () => {
    expect(fullWidthPunctuation("目录,按类别, 组织")).toBe(
      "目录，按类别，组织",
    );
    expect(fullWidthPunctuation("为什么?因为!所以:然后;最后")).toBe(
      "为什么？因为！所以：然后；最后",
    );
  });

  test("changes a mark after a closing quote or bracket", () => {
    expect(fullWidthPunctuation("称之为“王座”,而")).toBe("称之为“王座”，而");
    expect(fullWidthPunctuation("（注释）,然后")).toBe("（注释），然后");
  });

  test("changes a comma, colon or semicolon that a Chinese word follows", () => {
    expect(fullWidthPunctuation("支持RSS, 一切皆可订阅")).toBe(
      "支持RSS，一切皆可订阅",
    );
    expect(fullWidthPunctuation("GPT-4:强大")).toBe("GPT-4：强大");
  });

  test("leaves English, numbers and addresses inside Chinese alone", () => {
    for (const text of [
      "处理 RSS, Atom 和 RDF",
      "比例为3:2",
      "上午10:30开始",
      "共1,000篇",
      "见https://example.com:8080/a",
      "Yahoo!的历史",
      "What?的意思",
      "f(a, b)的结果",
    ]) {
      expect(fullWidthPunctuation(text)).toBe(text);
    }
  });

  test("reads a Han character outside the Basic Multilingual Plane", () => {
    expect(fullWidthPunctuation("𠀀,好")).toBe("𠀀，好");
  });

  test("leaves text that is already full-width unchanged", () => {
    const text = "这是一份目录，按类别组织：它仍在生长。";
    expect(fullWidthPunctuation(text)).toBe(text);
  });
});

describe("fullWidthProse", () => {
  test("changes the punctuation in a block's prose", () => {
    expect(fullWidthProse("审视这些感受,而是埋头苦干。")).toBe(
      "审视这些感受，而是埋头苦干。",
    );
    expect(fullWidthProse("**主题:** 新的计划")).toBe("**主题：** 新的计划");
    expect(fullWidthProse("- 2 个程序: 一个 API")).toBe("- 2 个程序：一个 API");
    expect(fullWidthProse("见[这篇文章,它](https://example.com/a)")).toBe(
      "见[这篇文章，它](https://example.com/a)",
    );
  });

  test("never touches syntax a reader does not see", () => {
    for (const markdown of [
      // A footnote definition's colon opens it.
      "[^1]: 中文的脚注",
      // An image's `!`, after Chinese.
      "中文![图](https://example.com/a.png)",
      // A code span, a link destination, a formula.
      "调用 `f(中,文)` 即可",
      "见[链接](https://example.com/中,文)",
      "公式 $a:中$ 成立",
    ]) {
      expect(fullWidthProse(markdown)).toBe(markdown);
    }
  });

  test("judges each text node on its own", () => {
    // The comma opens the text node after the emphasis, and Chinese follows
    // it there, so it changes.
    expect(fullWidthProse("**粗体**,然后继续")).toBe("**粗体**，然后继续");
    // Alone between two emphasis spans, it has no Chinese in its own node and
    // is left as it is: missing a slip is the safe way to be wrong.
    const alone = "**粗体**,**更多**";
    expect(fullWidthProse(alone)).toBe(alone);
  });

  test("leaves a code block and its fences untouched", () => {
    const markdown = "```\n中文,代码: 不变\n```";
    expect(fullWidthProse(markdown)).toBe(markdown);
  });
});
