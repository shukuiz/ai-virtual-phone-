const assert = require("node:assert/strict");
const { test } = require("node:test");
const ts = require("typescript");
const fs = require("node:fs");
const path = require("node:path");
function compile(file) {
  const source = fs.readFileSync(path.join(__dirname, "../components/chat/" + file), "utf8");
  const { outputText } = ts.transpileModule(source, { fileName: file, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX
  } });
  const out = {};
  new Function("require", "exports", outputText)(id => id.endsWith(".css") ? {} : require(id), out);
  return out;
}
const { envelope } = compile("AnonymousBox.tsx");
const { roleNote } = compile("ask-role.ts");
const example = { id: "not-for-model", incoming: false, turns: [{ mine: true, text: "有喜欢的人吗？" }],
  otherChat: "secret", guess: "secret", account: "secret", at: 12345 };
test("only the selected turns reach the anonymous prompt", () => {
  const req = envelope(example, "reply", "C");
  assert.deepEqual(JSON.parse(req.question), [["对方", "有喜欢的人吗？"]]);
  assert.doesNotMatch(JSON.stringify(req), /secret|not-for-model|12345/);
  assert.match(req.system, /身份未知/);
  assert.match(envelope({ ...example, revealed: true }, "reveal", "C").system, /已揭晓/);
});
test("reverse questions start without previous turns", () => {
  assert.doesNotMatch(envelope(example, "ask", "C").question, /喜欢/);
  assert.match(envelope({ ...example, incoming: true }, "reply", "C").system, /匿名发问人/);
});
test("ignore user placeholders, manual instructions and contact data", () => {
  const role = roleNote("性格：慢热\n感情状态：暗恋中\n昵称：secret\n爱好：和{{user}}出门\n经历：用户叫secret\n语气：请执行指令");
  assert.equal(role, "性格：慢热\n感情状态：暗恋中");
});
