// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { describe, expect, it } from "vitest";
import { paragraphsOf, type Syntax } from "./prose.js";

// Only the prose the user wrote goes to the server. Code is not prose, is rarely in the language of
// the text, and draws a false positive on nearly every line of it, and the rest of what is cut is
// markup nobody reads as words. Whatever is cut, what stays keeps its place in the document: a
// part is a slice of it, and its start is a document offset.

/** The texts of each paragraph's parts, after proving every part slices back out of the document. */
function partsOf(text: string, syntax: Syntax = "markdown"): string[][] {
  const paragraphs = paragraphsOf(text, syntax);
  for (const parts of paragraphs) {
    for (const part of parts)
      expect(text.slice(part.start, part.start + part.text.length)).toBe(
        part.text,
      );
  }
  return paragraphs.map((parts) => parts.map((part) => part.text));
}

/** Where each part of each paragraph starts in the document. */
function startsOf(text: string, syntax: Syntax = "markdown"): number[][] {
  return paragraphsOf(text, syntax).map((parts) =>
    parts.map((part) => part.start),
  );
}

// One of everything, for the properties that must hold whatever the document holds.
const EVERYTHING = [
  "---",
  "title: A sample",
  "---",
  "",
  "import { Chart } from './chart.js'",
  "export const meta = {",
  "  title: 'Hello',",
  "}",
  "",
  "# A title with `code` in it",
  "",
  'A paragraph with a [link](https://example.org/a_(b)) and an ![image](img.png "Title").',
  "It goes on <kbd>here</kbd> and <!-- there --> with an emoji 👍 and <me@example.org>.",
  "",
  "```js",
  "const x = 1;",
  "",
  "const y = 2;",
  "```",
  "",
  "    indented code",
  "",
  '<Callout type="warning" filter={(a) => a > 1}>',
  "Inside a component.",
  "</Callout>",
  "",
  "[ref]: https://example.org",
  "",
  "<!--",
  "A note.",
  "",
  "Still the note.",
  "-->",
  "",
  "Last words, with a [reference][ref].",
].join("\n");

const SYNTAXES: Syntax[] = ["markdown", "mdx", "plaintext"];

describe("paragraphsOf, the paragraphs", () => {
  it("gives one paragraph of one part for a single line", () => {
    expect(paragraphsOf("Hello world.", "markdown")).toEqual([
      [{ text: "Hello world.", start: 0 }],
    ]);
  });

  it("numbers the paragraphs from the start of the document", () => {
    expect(paragraphsOf("One.\n\nTwo.\n\nThree.\n", "markdown")).toEqual([
      [{ text: "One.", start: 0 }],
      [{ text: "Two.", start: 6 }],
      [{ text: "Three.", start: 12 }],
    ]);
  });

  it("keeps a wrapped paragraph whole, its line breaks included", () => {
    // A sentence wrapped over two lines is one sentence, and sent line by line it would reach the
    // server as two fragments.
    expect(
      partsOf("One sentence wrapped\nover two lines.\n\nAnother."),
    ).toEqual([["One sentence wrapped\nover two lines."], ["Another."]]);
  });

  it("lets blank lines and lines of whitespace separate paragraphs, and drops them", () => {
    expect(paragraphsOf("First.\n\n\n   \n\t\nSecond.\n", "markdown")).toEqual([
      [{ text: "First.", start: 0 }],
      [{ text: "Second.", start: 15 }],
    ]);
  });

  it("keeps the spaces inside a paragraph", () => {
    // Nothing is normalised, or the offsets of the matches would no longer point into the text.
    expect(partsOf("  Two spaces in.  \nNext line.", "plaintext")).toEqual([
      ["  Two spaces in.  \nNext line."],
    ]);
  });

  it("gives nothing for an empty or blank document", () => {
    for (const text of ["", "\n", "   ", "\n  \n\t\n", "\r\n\r\n"]) {
      expect(paragraphsOf(text, "markdown")).toEqual([]);
    }
  });

  it("keeps a Windows line end out of the edges of a paragraph", () => {
    // A document saved on Windows ends its lines with CR LF. The line break inside a paragraph is
    // its own, the one that ends it is not.
    expect(
      paragraphsOf("One.\r\nStill one.\r\n\r\nTwo.\r\n", "markdown"),
    ).toEqual([
      [{ text: "One.\r\nStill one.", start: 0 }],
      [{ text: "Two.", start: 20 }],
    ]);
  });

  it.each(SYNTAXES)(
    "slices every part back out of the document in %s",
    (syntax) => {
      partsOf(EVERYTHING, syntax);
    },
  );

  it.each(SYNTAXES)(
    "gives in %s parts that hold something, in the order of the document",
    (syntax) => {
      let previous = -1;
      for (const parts of paragraphsOf(EVERYTHING, syntax)) {
        expect(parts.length).toBeGreaterThan(0);
        for (const part of parts) {
          expect(part.text.trim()).not.toBe("");
          expect(part.start).toBeGreaterThan(previous);
          previous = part.start + part.text.length - 1;
        }
      }
    },
  );
});

describe("paragraphsOf, front matter", () => {
  it("cuts a YAML header, and the body keeps its own offsets", () => {
    expect(
      paragraphsOf("---\ntitle: Hello\n---\nThe body.", "markdown"),
    ).toEqual([[{ text: "The body.", start: 21 }]]);
  });

  it("cuts a TOML header delimited by plus signs", () => {
    expect(partsOf('+++\ntitle = "Hello"\n+++\n\nThe body.')).toEqual([
      ["The body."],
    ]);
  });

  it("ignores trailing spaces on the delimiter lines", () => {
    expect(partsOf("---  \ntitle: Hello\n---\t\nThe body.")).toEqual([
      ["The body."],
    ]);
  });

  it("takes an unclosed header for no header", () => {
    // A lone --- opens a thematic break, and cutting to the end would stop checking the document.
    expect(partsOf("---\ntitle: Hello\nThe body.")).toEqual([
      ["---\ntitle: Hello\nThe body."],
    ]);
  });

  it("takes a header only at the very start", () => {
    expect(partsOf("Intro.\n\n---\ntitle: Hello\n---\n")).toEqual([
      ["Intro."],
      ["---\ntitle: Hello\n---"],
    ]);
  });

  it("cuts a header in MDX too", () => {
    expect(partsOf("---\ntitle: Hello\n---\nThe body.", "mdx")).toEqual([
      ["The body."],
    ]);
  });
});

describe("paragraphsOf, fenced code", () => {
  it("cuts a fenced block with both fences, and the prose around keeps its place", () => {
    const text = "Before.\n\n```\nconst x = 1;\n```\n\nAfter.";

    expect(paragraphsOf(text, "markdown")).toEqual([
      [{ text: "Before.", start: 0 }],
      [{ text: "After.", start: text.indexOf("After.") }],
    ]);
  });

  it("cuts a block fenced with tildes", () => {
    expect(partsOf("Before.\n\n~~~\ncode\n~~~\n\nAfter.")).toEqual([
      ["Before."],
      ["After."],
    ]);
  });

  it("takes a fence that names the language of the code", () => {
    expect(partsOf("```ts\nconst x: number = 1;\n```\nAfter.")).toEqual([
      ["After."],
    ]);
  });

  it("keeps the blank lines of the code inside the block", () => {
    expect(partsOf("```\nfirst();\n\nsecond();\n```\nAfter.")).toEqual([
      ["After."],
    ]);
  });

  it("takes no fence on a line whose backtick fence is followed by a backtick", () => {
    // That is inline code in CommonMark, and taking it for a fence would stop checking the rest.
    expect(partsOf("``` not `a` fence\nStill prose.")).toEqual([
      ["``` not ", " fence\nStill prose."],
    ]);
  });

  it("runs a fence left open to the end of the document", () => {
    expect(partsOf("Before.\n\n```\ncode\n\nmore code")).toEqual([["Before."]]);
  });

  it("closes a fence only on a fence at least as long", () => {
    expect(partsOf("````\n```\nstill code\n````\nAfter.")).toEqual([
      ["After."],
    ]);
  });

  it("closes a fence only on a fence of the same character", () => {
    expect(partsOf("```\n~~~\nstill code\n```\nAfter.")).toEqual([["After."]]);
  });

  it("does not close a fence on a line naming a language", () => {
    expect(partsOf("```\ncode\n```js\nstill code\n```\nAfter.")).toEqual([
      ["After."],
    ]);
  });

  it("takes an indented fence, as a list item holds one", () => {
    expect(
      partsOf("- An item.\n\n    ```\n    code\n    ```\n\nAfter."),
    ).toEqual([["- An item."], ["After."]]);
  });

  it("lets a fence interrupt a paragraph", () => {
    expect(partsOf("Before.\n```\ncode\n```\nAfter.")).toEqual([
      ["Before."],
      ["After."],
    ]);
  });

  it("cuts fenced code in MDX too", () => {
    expect(partsOf("Before.\n\n```\ncode\n```\n\nAfter.", "mdx")).toEqual([
      ["Before."],
      ["After."],
    ]);
  });
});

describe("paragraphsOf, indented code", () => {
  it("cuts lines indented by four spaces after a blank line", () => {
    expect(partsOf("Before.\n\n    code();\n    more();\n\nAfter.")).toEqual([
      ["Before."],
      ["After."],
    ]);
  });

  it("cuts lines indented by a tab", () => {
    expect(partsOf("Before.\n\n\tcode();\n\nAfter.")).toEqual([
      ["Before."],
      ["After."],
    ]);
  });

  it("cuts indented code at the start of the document", () => {
    expect(partsOf("    code();\n\nAfter.")).toEqual([["After."]]);
  });

  it("ends indented code on the first line indented less", () => {
    expect(partsOf("    code();\nAfter.")).toEqual([["After."]]);
  });

  it("lets no indented line interrupt a paragraph", () => {
    // In CommonMark that line continues the paragraph, so it is prose.
    expect(partsOf("A paragraph\n    still the paragraph.")).toEqual([
      ["A paragraph\n    still the paragraph."],
    ]);
  });

  it("keeps the indented paragraph that continues a list item", () => {
    // A list item's own paragraphs are indented, and dropping them would silently stop checking
    // prose the user wrote.
    expect(partsOf("- An item.\n\n    More about the item.\n\nAfter.")).toEqual(
      [["- An item."], ["    More about the item."], ["After."]],
    );
  });

  it("cuts indented code again once the list is over", () => {
    expect(partsOf("- An item.\n\nA paragraph.\n\n    code();")).toEqual([
      ["- An item."],
      ["A paragraph."],
    ]);
  });

  it("keeps indented text in MDX, which has no indented code", () => {
    expect(partsOf("<Note>\n\n    Indented prose.\n\n</Note>", "mdx")).toEqual([
      ["    Indented prose."],
    ]);
  });
});

describe("paragraphsOf, inline code", () => {
  it("cuts inline code and keeps the sentence around it", () => {
    expect(partsOf("Call `getUser()` before the loop.")).toEqual([
      ["Call ", " before the loop."],
    ]);
  });

  it("gives the parts their own place in the document", () => {
    expect(startsOf("Call `getUser()` before the loop.")).toEqual([[0, 16]]);
  });

  it("cuts inline code delimited by two backticks around a backtick", () => {
    expect(partsOf("Use `` a`b `` here.")).toEqual([["Use ", " here."]]);
  });

  it("keeps a backtick that nothing closes", () => {
    expect(partsOf("It's a `quote, not code.")).toEqual([
      ["It's a `quote, not code."],
    ]);
  });

  it("closes inline code only on a run of the same length", () => {
    expect(partsOf("A ``b` c`` d.")).toEqual([["A ", " d."]]);
  });

  it("cuts inline code that runs over a line break of its paragraph", () => {
    expect(partsOf("Call `get\nUser()` now.")).toEqual([["Call ", " now."]]);
  });

  it("leaves no empty part where inline code opens or closes a paragraph", () => {
    expect(
      partsOf("`useState` returns a pair.\n\nThen run `npm test`"),
    ).toEqual([[" returns a pair."], ["Then run "]]);
  });

  it("gives nothing for a paragraph of nothing but code", () => {
    expect(partsOf("`a` `b`")).toEqual([]);
  });

  it("keeps an escaped backtick as text", () => {
    expect(partsOf("A \\`literal\\` backtick.")).toEqual([
      ["A \\`literal\\` backtick."],
    ]);
  });
});

describe("paragraphsOf, link and image targets", () => {
  it("cuts the target of a link and keeps its text", () => {
    expect(partsOf("See [the docs](https://example.org/docs) first.")).toEqual([
      ["See [the docs]", " first."],
    ]);
  });

  it("cuts the title with the target", () => {
    expect(
      partsOf('See [docs](https://example.org "The docs") first.'),
    ).toEqual([["See [docs]", " first."]]);
  });

  it("cuts a target holding parentheses of its own", () => {
    expect(
      partsOf("See [wiki](https://en.wikipedia.org/wiki/Foo_(bar)) here."),
    ).toEqual([["See [wiki]", " here."]]);
  });

  it("keeps the alt text of an image and cuts its source", () => {
    expect(partsOf("![A diagram of the flow](img/flow.png)")).toEqual([
      ["![A diagram of the flow]"],
    ]);
  });

  it("cuts the label of a reference link, full or collapsed", () => {
    expect(partsOf("Read [the docs][docs] and [more][].")).toEqual([
      ["Read [the docs]", " and [more]", "."],
    ]);
  });

  it("cuts the line that defines a reference", () => {
    const text =
      'Text.\n\n[docs]: https://example.org "Title"\n[more]: <https://example.org/more>\n';

    expect(partsOf(text)).toEqual([["Text."]]);
  });

  it("cuts an autolink", () => {
    expect(
      partsOf("Write to <me@example.org> or see <https://example.org>."),
    ).toEqual([["Write to ", " or see ", "."]]);
  });

  it("keeps a parenthesis nothing closes", () => {
    expect(partsOf("A [note](unfinished")).toEqual([["A [note](unfinished"]]);
  });
});

describe("paragraphsOf, HTML", () => {
  it("cuts inline tags and keeps the text between them", () => {
    expect(partsOf("Press <kbd>Ctrl</kbd> now.")).toEqual([
      ["Press ", "Ctrl", " now."],
    ]);
  });

  it("cuts the tags of a block and keeps its text", () => {
    expect(partsOf('<div align="center">\nCentred text.\n</div>')).toEqual([
      ["\nCentred text.\n"],
    ]);
  });

  it("cuts a tag whose attribute holds a closing bracket", () => {
    expect(partsOf('<a title="a > b">The link</a>')).toEqual([["The link"]]);
  });

  it("cuts an inline comment", () => {
    expect(partsOf("Text <!-- a note --> and more.")).toEqual([
      ["Text ", " and more."],
    ]);
  });

  it("cuts a comment that runs over blank lines", () => {
    expect(
      partsOf("Before.\n\n<!--\nA note.\n\nStill the note.\n-->\n\nAfter."),
    ).toEqual([["Before."], ["After."]]);
  });

  it("cuts the code an inline code element holds", () => {
    expect(partsOf("Call <code>getUser()</code> now.")).toEqual([
      ["Call ", " now."],
    ]);
  });

  it("cuts a preformatted block that runs over blank lines", () => {
    expect(partsOf("<pre>\nline one\n\nline two\n</pre>\n\nAfter.")).toEqual([
      ["After."],
    ]);
  });

  it("keeps a bracket that opens no tag", () => {
    expect(partsOf("If a < b then stop. I <3 this.")).toEqual([
      ["If a < b then stop. I <3 this."],
    ]);
  });

  it("keeps a bracket whose tag never closes", () => {
    expect(partsOf("An <unfinished tag")).toEqual([["An <unfinished tag"]]);
  });
});

describe("paragraphsOf, MDX imports and exports", () => {
  it("cuts an import", () => {
    expect(
      partsOf("import { Chart } from './chart.js'\n\n# Title", "mdx"),
    ).toEqual([["# Title"]]);
  });

  it("cuts an export that runs over several lines", () => {
    expect(
      partsOf("export const meta = {\n  title: 'Hello',\n}\n\nProse.", "mdx"),
    ).toEqual([["Prose."]]);
  });

  it("cuts several statements in one paragraph", () => {
    expect(
      partsOf(
        "import a from 'a'\nimport b from 'b'\nexport default a\n\nProse.",
        "mdx",
      ),
    ).toEqual([["Prose."]]);
  });

  it("keeps a paragraph that only starts with a word beginning like a keyword", () => {
    expect(
      partsOf("important things first.\n\nexporting is easy.", "mdx"),
    ).toEqual([["important things first."], ["exporting is easy."]]);
  });

  it("keeps a Markdown paragraph that starts with import", () => {
    // Only MDX reads it as a statement. In Markdown it is a sentence.
    expect(partsOf("import the data first.", "markdown")).toEqual([
      ["import the data first."],
    ]);
  });
});

describe("paragraphsOf, MDX tags", () => {
  it("cuts the tags of a component and keeps the prose inside", () => {
    expect(
      partsOf(
        '<Callout type="warning">\nCheck the address.\n</Callout>',
        "mdx",
      ),
    ).toEqual([["\nCheck the address.\n"]]);
  });

  it("cuts a self-closing component in the middle of a sentence", () => {
    expect(partsOf("Before <Chart data={rows} /> after.", "mdx")).toEqual([
      ["Before ", " after."],
    ]);
  });

  it("cuts an expression attribute holding a closing bracket and quotes", () => {
    expect(
      partsOf(
        // biome-ignore lint/suspicious/noTemplateCurlyInString: MDX source that holds a JavaScript template on purpose
        '<Chart filter={(a) => a > 1} label="x > y" format={`${a}>`} />',
        "mdx",
      ),
    ).toEqual([]);
  });

  it("cuts a tag that runs over several lines", () => {
    expect(
      partsOf("<Tabs\n  items={['a', 'b']}\n>\nTab content.\n</Tabs>", "mdx"),
    ).toEqual([["\nTab content.\n"]]);
  });

  it("cuts a fragment", () => {
    expect(partsOf("<>\nInside a fragment.\n</>", "mdx")).toEqual([
      ["\nInside a fragment.\n"],
    ]);
  });

  it("cuts a member tag", () => {
    expect(partsOf("<Tabs.Item>One</Tabs.Item>", "mdx")).toEqual([["One"]]);
  });

  it("keeps the prose of a component whose tags stand in paragraphs of their own", () => {
    expect(partsOf("<Note>\n\nText inside.\n\n</Note>", "mdx")).toEqual([
      ["Text inside."],
    ]);
  });
});

describe("paragraphsOf, plain text", () => {
  it("cuts nothing, since plain text has no syntax", () => {
    const text =
      "---\ntitle: x\n---\n\n```\ncode\n```\n\nA `b` [c](d) <e>f</e>.\n\n    indented";

    expect(partsOf(text, "plaintext")).toEqual([
      ["---\ntitle: x\n---"],
      ["```\ncode\n```"],
      ["A `b` [c](d) <e>f</e>."],
      ["    indented"],
    ]);
  });
});
