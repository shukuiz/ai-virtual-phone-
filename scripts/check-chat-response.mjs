// Run with Node 22.18+ using built-in TypeScript stripping.
import assert from "node:assert/strict";
import { readChatResponse } from "../lib/sse-json.ts";

const read = body => readChatResponse(new Response(body, {
    headers: { "content-type": "application/json" }
}), "openai-compatible");
const frame = delta => ({ choices: [{ index: 0, delta }] });
const events = (...frames) => frames.map(f => "data: " + JSON.stringify(f)).join("\r\n\r\n");
const end = "\r\n\r\ndata: [DONE]";
const plain = { choices: [{ message: { content: "你好" } }] };
assert.deepEqual(await read(JSON.stringify(plain)), plain);
const chat = await read(": ping\r\n\r\n" + events(
    frame({ reasoning_content: "想" }), frame({ content: "你" }), frame({ content: "好" }),
    { choices: [{ finish_reason: "stop" }] }, { choices: [], usage: { total_tokens: 42 } }
) + end);
assert.equal(chat.choices[0].message.content, "你好");
assert.equal(chat.choices[0].message.reasoning_content, "想");
assert.equal(chat.choices[0].finish_reason, "stop");
assert.equal(chat.usage.total_tokens, 42);
const tools = events(frame({ tool_calls: [
    { index: 1, id: "b", function: { name: "second", arguments: "{}" } },
    { index: 0, id: "a", function: { name: "first", arguments: '{"x":' } }
] }), frame({ tool_calls: [{ index: 0, function: { arguments: "1}" } }] }));
const calls = (await read(tools + end)).choices[0].message.tool_calls;
assert.deepEqual(calls.map(c => [c.id, c.function.name, JSON.parse(c.function.arguments)]),
    [["a", "first", { x: 1 }], ["b", "second", {}]]);
await assert.rejects(read(tools), /未完整/);
await assert.rejects(read(tools + "\n\ndata: {bad" + end), /不完整/);
await assert.rejects(read(events({ error: { message: "private" } })), /错误/);
await assert.rejects(read("<html>"), /网页/);
await assert.rejects(read(""), /空内容/);
await assert.rejects(read("{"), /JSON/);
console.log("Chat response checks passed");
