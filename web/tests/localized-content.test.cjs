const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../src/lib/localized-content.ts"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const compiledModule = { exports: {} };
new Function("exports", compiled.outputText)(compiledModule.exports);
const { localizedText, humanizeSlug } = compiledModule.exports;
const dict = { "专题课程": "Featured Courses" };
const t = (message) => dict[message] || message;

test("english mode prefers stored english, then dictionary, then fallback", () => {
  assert.equal(localizedText("en", t, "我的题集", "My Study Plan", "Untitled"), "My Study Plan");
  assert.equal(localizedText("en", t, "专题课程", "", "Untitled"), "Featured Courses");
  assert.equal(localizedText("en", t, "我的自定义项目", "", "Custom Project"), "Custom Project");
  assert.equal(localizedText("en", t, "CS336 Lab", "", "Untitled"), "CS336 Lab");
  assert.equal(localizedText("en", t, "", "", ""), "");
});

test("chinese mode keeps the chinese original", () => {
  assert.equal(localizedText("zh-CN", t, "我的题集", "My Study Plan", "未命名"), "我的题集");
  assert.equal(humanizeSlug("cs336-assignment_1"), "Cs336 Assignment 1");
});
