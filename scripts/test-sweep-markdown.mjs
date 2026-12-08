// Repro tests for the bug sweep's logic stack: markdown editing, task ordering,
// review links and uploaded image refs. Each test asserts the CORRECT behaviour,
// so it fails while the bug exists. Controls are cases that already work.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
const cache = new Map();

function load(name) {
  if (cache.has(name)) return cache.get(name);
  const exports = {};
  cache.set(name, exports);
  const code = ts.transpileModule(
    readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  vm.runInNewContext(code, {
    exports,
    require: (id) => (id.startsWith("./") ? load(id.slice(2)) : require(id)),
    URL,
    console,
    process,
    Buffer,
  }, { filename: `${name}.ts` });
  return exports;
}

const { codeBlock, bold, italic, heading } = load("markdown-edit");
const { checklistProgress, toggleTask } = load("beads-view");
const { reviewLinks } = load("review-links");

// Counts the checkboxes react-markdown + remark-gfm actually render, through
// the same custom `input` component DescriptionContent uses.
function countRenderedCheckboxes(markdown) {
  let count = 0;
  renderToStaticMarkup(
    React.createElement(ReactMarkdown, {
      remarkPlugins: [remarkGfm],
      components: {
        input: ({ type, checked }) => {
          if (type !== "checkbox") return null;
          count += 1;
          return React.createElement("input", {
            type: "checkbox",
            checked: !!checked,
            disabled: true,
          });
        },
      },
    }, markdown),
  );
  return count;
}

// Counts rendered images, keeping attachment:// refs intact like the component.
function countRenderedImages(markdown) {
  let count = 0;
  renderToStaticMarkup(
    React.createElement(ReactMarkdown, {
      remarkPlugins: [remarkGfm],
      urlTransform: (url) =>
        /^(https?:|mailto:|attachment:\/\/)/i.test(url) ? url : "",
      components: {
        img: ({ src, alt }) => {
          count += 1;
          return React.createElement("img", {
            src: typeof src === "string" ? src : "",
            alt: typeof alt === "string" ? alt : "",
          });
        },
      },
    }, markdown),
  );
  return count;
}

let testCount = 0;
let reproduced = 0;
let controlFailures = 0;

function test(name, fn) {
  testCount += 1;
  try {
    fn();
    console.log(`PASSES (bug not reproduced): ${name}`);
  } catch (error) {
    if (error?.code !== "ERR_ASSERTION") {
      console.error(`ERROR while running: ${name}`);
      throw error;
    }
    reproduced += 1;
    console.log(`FAILS as expected: ${name}`);
    console.log(error.message.split("\n").map((line) => `  ${line}`).join("\n"));
  }
}

function control(name, fn) {
  try {
    fn();
    console.log(`PASS control: ${name}`);
  } catch (error) {
    if (error?.code !== "ERR_ASSERTION") throw error;
    controlFailures += 1;
    console.log(`FAIL control (new finding): ${name}`);
    console.log(error.message.split("\n").map((line) => `  ${line}`).join("\n"));
  }
}

// D1: the closing fence must stay on its own line, so following prose is not
// swallowed into the code block.
test("D1 codeBlock keeps the closing fence on its own line", () => {
  const result = codeBlock({ value: "abc DEF ghi", start: 4, end: 7 });
  const glued = result.value
    .split("\n")
    .filter((line) => line.includes("```"))
    .filter((line) => line.trim() !== "```");
  assert.deepEqual(glued, [], `prose swallowed into the code block: ${JSON.stringify(result.value)}`);
});

control("D1 a whole-line selection already ends with a lone fence", () => {
  assert.equal(
    codeBlock({ value: "abc\nDEF\nghi", start: 4, end: 7 }).value,
    "abc\n```\nDEF\n```\nghi",
  );
});

// D2: renderer and TASK_RE must agree on which lines are task items, and
// toggleTask(0) must flip the line of the first rendered checkbox.
test("D2 rendered checkboxes match checklistProgress and toggleTask order", () => {
  const cases = [
    { markdown: "> - [ ] q\n- [ ] a", expectedToggle: "> - [x] q\n- [ ] a" },
    { markdown: "```\n- [ ] code\n```\n- [ ] real", expectedToggle: "```\n- [ ] code\n```\n- [x] real" },
  ];
  const problems = [];
  for (const { markdown, expectedToggle } of cases) {
    const rendered = countRenderedCheckboxes(markdown);
    const total = checklistProgress(markdown).total;
    if (rendered !== total) {
      problems.push(`${JSON.stringify(markdown)}: rendered ${rendered} checkboxes, checklistProgress total ${total}`);
    }
    const toggled = toggleTask(markdown, 0);
    if (toggled !== expectedToggle) {
      problems.push(`${JSON.stringify(markdown)}: toggleTask(0) gave ${JSON.stringify(toggled)}, expected ${JSON.stringify(expectedToggle)}`);
    }
  }
  assert.equal(problems.length, 0, problems.join(" | "));
});

// D3: italic over already-bold text must add emphasis without removing bold.
test("D3 italic on bold text keeps the bold markers", () => {
  assert.equal(italic({ value: "**text**", start: 2, end: 6 }).value, "***text***");
});

control("D3 bold on italic text already nests correctly", () => {
  assert.equal(bold({ value: "*text*", start: 1, end: 5 }).value, "***text***");
});

// D5: reviewLinks must return the URL itself, not the markdown delimiters.
test("D5 reviewLinks strips backticks and bold markers from URLs", () => {
  assert.deepEqual(
    [...reviewLinks({ description: "See `https://example.com/one` and **https://example.org/two**" })],
    ["https://example.com/one", "https://example.org/two"],
  );
});

control("D5 plain URLs are still listed", () => {
  assert.deepEqual(
    [...reviewLinks({ description: "https://example.com/plain" })],
    ["https://example.com/plain"],
  );
});

// D6: a cursor at offset 0 of a newline-prefixed value sits on the first,
// empty line, so the heading prefix must go there.
test("D6 heading at offset 0 prefixes its own line", () => {
  assert.equal(heading({ value: "\nabc", start: 0, end: 0 }).value, "## \nabc");
});

control("D6 heading prefixes a normal line", () => {
  assert.equal(heading({ value: "abc", start: 0, end: 0 }).value, "## abc");
});

// E4: the uploader escapes `[` and `]` in alt text, so a filename containing
// `]` is written `![a\]b.png](...)` and still renders one image.
test("E4 a filename containing ] still renders one image", () => {
  assert.equal(
    countRenderedImages("![a\\]b.png](attachment://b/1)"),
    1,
    "the uploader's escaped markdown rendered no image",
  );
});

control("E4 a filename with balanced brackets renders", () => {
  assert.equal(countRenderedImages("![ok[1].png](attachment://b/1)"), 1);
});

console.log(`\nSummary: ${reproduced}/${testCount} tests failed as expected, ${controlFailures} control failure(s).`);
// Red while any bug reproduces, green once every fix lands and controls pass.
process.exitCode = reproduced > 0 || controlFailures > 0 ? 1 : 0;
