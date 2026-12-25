import assert from "node:assert/strict";
import vm from "node:vm";
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";

const jiti = createJiti(import.meta.url, { alias: { "@": fileURLToPath(new URL("../", import.meta.url)) } });
const { splitDocumentText } = await jiti.import("../lib/document-import.ts");
const { parseWorldBookFromJson } = await jiti.import("../lib/settings-storage.ts");
const { parseMixMaterialsFromJson } = await jiti.import("../lib/mixology/transfer.ts");
const { extractUsage } = await jiti.import("../lib/api-helpers.ts");
const { buildProviderRequest, parseProviderResponse } = await jiti.import("../lib/llm-provider-adapter.ts");

assert.deepEqual(splitDocumentText("标题\n内容\n\n第二段"), [{ name: "标题", content: "标题\n内容" }, { name: "第二段", content: "第二段" }]);
const book = parseWorldBookFromJson(JSON.stringify({ name: "测试", entries: { a: { content: "生日。细节", probability: 0, useProbability: true } } }));
assert.equal(book.entries[0].comment, "生日");
assert.equal(book.entries[0].probability, 0);
assert.equal(parseWorldBookFromJson('{"过去":"记忆"}').entries[0].comment, "过去");
assert.equal(parseWorldBookFromJson('{"name":"空书","entries":[]}').entries.length, 0);

const mats = parseMixMaterialsFromJson(JSON.stringify({ spec: "chara_card_v2", data: {
  name: "Test", first_mes: "hello", alternate_greetings: ["hi"], description: "persona", character_book: {
    entries: [{ keys: ["hello"], content: "lore" }, { content: "disabled", enabled: false }]
  }
} }), true);
assert.equal(mats.length, 3);
assert.equal(mats[2].book.enabled, false);
assert.equal(mats[0].kind, "character");
assert.deepEqual(mats[0].openings, ["hello", "hi"]);
assert.deepEqual(mats[1].defaultWhen.words, ["hello"]);
const importedPreset = parseMixMaterialsFromJson(JSON.stringify({
  prompts: [{ identifier: "one", content: "first" }, { identifier: "two", content: "second" }],
  prompt_order: [{ order: [{ identifier: "two", enabled: true }, { identifier: "one", enabled: false }] }]
} ));
assert.equal(importedPreset[0].content, "second");
assert.equal(parseMixMaterialsFromJson('{"scriptName":"a","findRegex":"abc","replaceString":"d"}')[0].kind, "filter");
assert.equal(parseMixMaterialsFromJson('{"name":"hook","script":"function onBeforeSend(ctx) { return {}; }"}')[0].trusted, false);
const helper = parseMixMaterialsFromJson(JSON.stringify({ script: "eventOn(tavern_events.MESSAGE_RECEIVED, async id => { replaceVariables({seen: true}, {type:'chat'}); await setChatMessages([{message_id:id,message:'changed'}]); });" }))[0];
const self = {};
vm.runInNewContext(helper.script, {self});
const processed = await self.onRawReply({store:{},turnCount:1,charName:"A",userName:"B",raw:"original"});
assert.equal(processed.raw, "changed");
assert.equal(JSON.parse(processed.store.tavernVariables).seen, true);
assert.throws(() => parseMixMaterialsFromJson('{"script":"TavernHelper.getVariables()"}'), /不支持的接口/);
assert.equal(extractUsage({ usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 75 } } }).cached_tokens, 75);
assert.equal(extractUsage({ message: { usage: { cache_read_input_tokens: 123 } } }).cached_tokens, 123);
assert.equal(extractUsage({ usageMetadata: { cachedContentTokenCount: 42 } }).cached_tokens, 42);
assert.equal(parseProviderResponse("anthropic", { usage: { input_tokens: 1, cache_read_input_tokens: 10, cache_creation_input_tokens: 5 }, content: [] }).usage.prompt_tokens, 16);

const request = buildProviderRequest({ provider: "Anthropic", apiKey: "test", defaultModel: "claude-sonnet-4-5", enableImageRecognition: false }, null,
  [{role:"system", content:"a".repeat(5000)+"时间背景（仅在话题相关时参考）：今天"}, {role:"user", content:"hello"}]);
assert.equal(request.body.system[0].cache_control.type, "ephemeral");
assert.equal(request.body.system[1].text, "时间背景（仅在话题相关时参考）：今天");
console.log("Phone enhancements checks passed.");
