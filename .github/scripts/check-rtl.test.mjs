// Tests for check-rtl.mjs: each refused form goes red, each allowed form stays green.
// Run: node --test .github/scripts/check-rtl.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { check, declarationProblem, scanHtml } from "./check-rtl.mjs";

const page = (css, body = "<main></main>") =>
  `<!doctype html>\n<html lang="ar" dir="rtl">\n<head>\n<style>\n${css}\n</style>\n</head>\n<body>${body}</body>\n</html>`;

test("physical longhands are refused with their logical replacement", () => {
  const cases = {
    "margin-left": "margin-inline-start",
    "padding-right": "padding-inline-end",
    "scroll-margin-left": "scroll-margin-inline-start",
    left: "inset-inline-start",
    right: "inset-inline-end",
    "border-left": "border-inline-start",
    "border-right-color": "border-inline-end-color",
    "border-top-left-radius": "border-start-start-radius",
    "border-bottom-right-radius": "border-end-end-radius",
  };
  for (const [property, logical] of Object.entries(cases)) {
    const problem = declarationProblem(property, "1rem");
    assert.ok(problem, property);
    assert.match(problem, new RegExp(logical), property);
  }
});

test("left/right keywords are refused, logical keywords are not", () => {
  assert.match(declarationProblem("text-align", "left"), /text-align: start/);
  assert.match(declarationProblem("text-align", "RIGHT !important"), /text-align: end/);
  assert.match(declarationProblem("float", "right"), /float: inline-end/);
  assert.match(declarationProblem("clear", "left"), /clear: inline-start/);
  for (const value of ["center", "start", "end", "justify"]) assert.equal(declarationProblem("text-align", value), null);
  assert.equal(declarationProblem("float", "inline-start"), null);
});

test("asymmetric shorthands are refused, symmetric ones are not", () => {
  assert.ok(declarationProblem("margin", "0 1rem 0 2rem"));
  assert.equal(declarationProblem("padding", "1px 2px 3px"), null);
  assert.ok(declarationProblem("inset", "0 auto 0 0"));
  assert.ok(declarationProblem("border-width", "1px 2px 1px 3px"));
  assert.equal(declarationProblem("margin", "0"), null);
  assert.equal(declarationProblem("padding", "1.5rem"), null);
  assert.equal(declarationProblem("margin", "0px 1rem 0 1rem"), null);
  assert.equal(declarationProblem("margin", "calc(1rem + 2px) var(--x, 0 1px)"), null);
  assert.ok(declarationProblem("border-radius", "4px 0 0 4px"));
  assert.equal(declarationProblem("border-radius", "4px"), null);
  assert.ok(declarationProblem("border-radius", "4px / 2px 0"));
});

test("direction and unicode-bidi stay allowed (the LTR @handle island)", () => {
  assert.equal(declarationProblem("direction", "ltr"), null);
  assert.equal(declarationProblem("unicode-bidi", "embed"), null);
  assert.equal(declarationProblem("margin-inline-start", "1rem"), null);
});

test("scanHtml reads <style>, @media blocks and style attributes, with line numbers", () => {
  const html = page("main{max-width:26rem}\n@media (min-width: 40rem){ h1{margin-left:1rem} }\n/* margin-right:1rem */", '<p style="color:red; padding-right: 2px">x</p>');
  const findings = scanHtml(html);
  assert.equal(findings.length, 2);
  assert.deepEqual(findings.map((f) => f.property), ["margin-left", "padding-right"]);
  assert.equal(findings[0].selector, "h1");
  assert.equal(findings[0].line, 6);
  assert.equal(findings[1].selector, "<p style>");
  assert.equal(findings[1].line, 10);
});

test("quoted strings and earlier attribute values cannot hide or fake a declaration", () => {
  assert.deepEqual(scanHtml(page('main{content:"}"; left:0}')).map((f) => f.property), ["left"]);
  assert.deepEqual(scanHtml(page('main{background:url("a;b{c}.png"); padding-right:1px}')).map((f) => f.property), ["padding-right"]);
  assert.deepEqual(scanHtml(page("main{content:'/*'; margin-left:1px}")).map((f) => f.property), ["margin-left"]);
  assert.deepEqual(scanHtml(page("", '<a title="x>y" style="float:left">z</a>')).map((f) => f.property), ["float"]);
  assert.deepEqual(scanHtml(page("", '<a title="a style=\'left:0\'">z</a>')), []);
});

test("custom properties are skipped", () => {
  assert.deepEqual(scanHtml(page(":root{--margin-left:1rem}")), []);
});

test("check applies the allowlist and refuses stale or reasonless entries", () => {
  const files = { "a.html": page(".x{left:0}") };
  const read = (file) => files[file];
  assert.equal(check(["a.html"], read, []).length, 1);
  const entry = { file: "a.html", selector: ".x", property: "left", reason: "test" };
  assert.deepEqual(check(["a.html"], read, [entry]), []);
  const stale = { file: "a.html", selector: ".y", property: "left", reason: "test" };
  assert.equal(check(["a.html"], read, [entry, stale]).length, 1);
  const reasonless = { file: "a.html", selector: ".x", property: "left", reason: " " };
  assert.equal(check(["a.html"], read, [reasonless]).length, 1);
});
