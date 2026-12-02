#!/usr/bin/env node
// Logical CSS properties only, in every page of sada-connect.
//
// The pages are Arabic and right to left (<html lang="ar" dir="rtl">, checked by the CI step
// before this one). A side is named by the reading direction (start, end), never left or right,
// so a page stays correct if a left-to-right island or page is ever added, and the CSS reads the
// way the page reads. This is the org's regex check for repos without a build step (checklist
// item ci-web-lint), modelled on the physical-property check in sharon-web scripts/check.mjs.
//
// Refused, each with its logical replacement:
//   - margin-, padding-, scroll-margin- and scroll-padding-left/right
//   - left/right (use inset-inline-start/end)
//   - border-left*/border-right* and the four physical corner radii
//   - text-align, text-align-last, float and clear set to left or right
//   - a box shorthand (margin, padding, inset, scroll-margin, scroll-padding, border-width,
//     border-style, border-color) whose right and left values differ, and a border-radius whose
//     left and right corners differ: each is a physical side in shorthand form.
// Read: every <style> element and every style="" attribute of every file given on the command
// line (CI passes the tracked *.html files). `direction` and `unicode-bidi` are not refused:
// the pages use them for the left-to-right @handle island.
//
// PHYSICAL_ALLOWLIST takes an exception only with its reason, keyed by file, selector list and
// property; an entry that matches nothing is an error too. It is empty: no page had a physical
// property on 2026-12-02.
//
// Zero dependencies: node:fs and node:url only. Exit 1 on any finding.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const PHYSICAL_ALLOWLIST = [
  // { file: "connected.html", selector: ".example", property: "left", reason: "why no logical property can do this" },
];

const SIDES = {
  left: { logical: "start" },
  right: { logical: "end" },
};

const BOX_SHORTHANDS = new Set([
  "margin",
  "padding",
  "inset",
  "scroll-margin",
  "scroll-padding",
  "border-width",
  "border-style",
  "border-color",
]);

const KEYWORD_VALUES = new Map([
  ["text-align", (side) => side.logical],
  ["text-align-last", (side) => side.logical],
  ["float", (side) => `inline-${side.logical}`],
  ["clear", (side) => `inline-${side.logical}`],
]);

// A physical longhand's logical replacement, or null.
function physicalLonghand(property) {
  let match = property.match(/^(margin|padding|scroll-margin|scroll-padding)-(left|right)$/);
  if (match) return `${match[1]}-inline-${SIDES[match[2]].logical}`;
  match = property.match(/^(left|right)$/);
  if (match) return `inset-inline-${SIDES[match[1]].logical}`;
  match = property.match(/^border-(top|bottom)-(left|right)-radius$/);
  if (match) return `border-${match[1] === "top" ? "start" : "end"}-${SIDES[match[2]].logical}-radius`;
  match = property.match(/^border-(left|right)(-.+)?$/);
  if (match) return `border-inline-${SIDES[match[1]].logical}${match[2] ?? ""}`;
  return null;
}

// A value's top-level words, a top-level "/" as its own word: spaces inside var(), calc() and the
// like do not split it. Zero lengths compare equal whatever their unit.
function words(value) {
  const found = [];
  let depth = 0;
  let word = "";
  const flush = () => {
    const normal = word.toLowerCase().replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1");
    if (normal) found.push(/^[+-]?(?:0*\.)?0+(?:[a-z]+|%)?$/.test(normal) ? "0" : normal);
    word = "";
  };
  for (const ch of value.replace(/\s*!\s*important\s*$/i, "")) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && /\s/.test(ch)) flush();
    else if (depth === 0 && ch === "/") {
      flush();
      found.push("/");
    } else word += ch;
  }
  flush();
  return found;
}

const fourSides = ([a, b = a, c = a, d = b]) => [a, b, c, d];

const radiusLists = (tokens) =>
  tokens.reduce(
    (lists, token) => {
      if (token === "/") lists.push([]);
      else lists.at(-1).push(token);
      return lists;
    },
    [[]],
  );

// The problem with one declaration, or null.
export function declarationProblem(property, value) {
  const longhand = physicalLonghand(property);
  if (longhand) return `${property} names a physical side; use ${longhand}`;
  const keyword = value.toLowerCase().replace(/\s*!\s*important\s*$/, "").trim();
  if (KEYWORD_VALUES.has(property) && Object.hasOwn(SIDES, keyword)) {
    return `${property}: ${value} names a physical side; use ${property}: ${KEYWORD_VALUES.get(property)(SIDES[keyword])}`;
  }
  if (BOX_SHORTHANDS.has(property)) {
    const box = fourSides(words(value));
    if (box[1] !== box[3]) {
      const border = property.match(/^border-(width|style|color)$/);
      const pair = border
        ? `border-inline-start-${border[1]} and border-inline-end-${border[1]}`
        : `${property}-inline-start and ${property}-inline-end`;
      return `${property}: ${value} gives the right and left sides different values; keep them equal, or set ${pair}`;
    }
  }
  if (property === "border-radius") {
    const radii = radiusLists(words(value)).map(fourSides);
    if (radii.some(([tl, tr, br, bl]) => tl !== tr || br !== bl)) {
      return `border-radius: ${value} rounds the left and right corners differently; use border-start-start-radius, border-start-end-radius, border-end-start-radius and border-end-end-radius`;
    }
  }
  return null;
}

// Declarations of a block body, with each one's offset into the body.
function declarations(body) {
  const found = [];
  let start = 0;
  let depth = 0;
  let quote = null;
  const push = (end) => {
    const text = body.slice(start, end);
    const colon = text.indexOf(":");
    if (colon > 0) {
      const property = text.slice(0, colon).trim().toLowerCase();
      const value = text.slice(colon + 1).trim();
      const lead = text.length - text.trimStart().length;
      if (property && value) found.push({ property, value, offset: start + lead });
    }
    start = end + 1;
  };
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === ";" && depth === 0) push(i);
  }
  push(body.length);
  return found;
}

// Comments, and the text inside quoted strings, replaced by spaces of the same length, so
// offsets stay true and a "{", "}" or ";" inside content: "..." or url("...") cannot end a rule.
const blankCommentsAndStrings = (css) =>
  css.replace(/\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g, (token) =>
    token.startsWith("/*")
      ? token.replace(/[^\n]/g, " ")
      : token[0] + token.slice(1, -1).replace(/[^\n]/g, " ") + token.at(-1),
  );

const lineAt = (text, offset) => text.slice(0, offset).split("\n").length;

// Every finding in one HTML document: { line, selector, property, problem }.
export function scanHtml(html) {
  const findings = [];
  // <style> elements: innermost rule blocks (an @media block's rules are found inside it).
  for (const style of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    const cssStart = style.index + style[0].indexOf(">") + 1;
    const css = blankCommentsAndStrings(style[1]);
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = rule[1].trim().replace(/\s+/g, " ");
      if (selector.startsWith("@")) continue;
      const bodyStart = cssStart + rule.index + rule[0].indexOf("{") + 1;
      for (const { property, value, offset } of declarations(rule[2])) {
        if (property.startsWith("--")) continue;
        const problem = declarationProblem(property, value);
        if (problem) findings.push({ line: lineAt(html, bodyStart + offset), selector, property, problem });
      }
    }
  }
  // style="" attributes on any element; quoted values of earlier attributes are skipped whole,
  // so a ">" or a " style=" inside them neither ends the tag nor counts as the attribute.
  for (const attr of html.matchAll(/<([a-z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*?\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    const body = attr[3] ?? attr[4];
    const bodyStart = attr.index + attr[0].length - body.length - 1;
    for (const { property, value, offset } of declarations(body)) {
      if (property.startsWith("--")) continue;
      const problem = declarationProblem(property, value);
      if (problem) {
        findings.push({ line: lineAt(html, bodyStart + offset), selector: `<${attr[1].toLowerCase()} style>`, property, problem });
      }
    }
  }
  return findings;
}

// Findings across files after the allowlist, plus allowlist errors. Returns error strings.
export function check(files, read = (file) => readFileSync(file, "utf8"), allowlist = PHYSICAL_ALLOWLIST) {
  const errors = [];
  const used = new Set();
  for (const file of files) {
    for (const finding of scanHtml(read(file))) {
      const exception = allowlist.find(
        (entry) => entry.file === file && entry.selector === finding.selector && entry.property === finding.property,
      );
      if (exception) used.add(exception);
      else errors.push({ file, line: finding.line, message: `${finding.selector}: ${finding.problem}` });
    }
  }
  for (const entry of allowlist) {
    if (!entry.reason?.trim()) {
      errors.push({ file: ".github/scripts/check-rtl.mjs", line: 1, message: `PHYSICAL_ALLOWLIST ${entry.file} ${entry.selector} ${entry.property} has no reason` });
    }
    if (!used.has(entry)) {
      errors.push({ file: ".github/scripts/check-rtl.mjs", line: 1, message: `PHYSICAL_ALLOWLIST ${entry.file} ${entry.selector} ${entry.property} matches no physical declaration; remove it` });
    }
  }
  return errors;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error("usage: node .github/scripts/check-rtl.mjs <file.html>...");
    process.exit(2);
  }
  const errors = check(files);
  const annotate = process.env.GITHUB_ACTIONS === "true";
  for (const { file, line, message } of errors) {
    console.error(annotate ? `::error file=${file},line=${line}::${message}` : `${file}:${line}: ${message}`);
  }
  if (errors.length > 0) process.exit(1);
  console.log(`Logical CSS properties only: ${files.length} file(s), no physical side.`);
}
