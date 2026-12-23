// Run with Node 22.18+ (native TypeScript stripping).
import assert from "node:assert/strict";
import { fetchWithTemperatureFallback } from "../lib/llm-temperature-fallback.ts";

const unsupported = JSON.stringify({ error: { message: "claude-sonnet-5-5 does not support non-default temperature", type: "invalid_request_error" } });
const original = { model: "claude-sonnet-5-5", messages: [{role: "user", content: "你好"}], temperature: 0.2, max_tokens: 4096, stream: true, tools: [{ type: "function" }] };
async function run(payload, firstStatus, firstBody, secondStatus = 200) {
    const sent = [];
    const response = await fetchWithTemperatureFallback(JSON.stringify(payload), async body => {
        sent.push(JSON.parse(body));
        return sent.length === 1 ? new Response(firstBody, {status:firstStatus}) : new Response("OK", {status:secondStatus});
    });
    return { sent, response };
}

let result = await run(original, 400, unsupported);
const {temperature, ...expected} = original;
assert.deepEqual(result.sent, [original, expected]);
assert.equal(await result.response.text(), "OK");

result = await run(original, 200, "fine");
assert.deepEqual(result.sent, [original]);
assert.equal(await result.response.text(), "fine");

for (const [status, message] of [
    [400, '{"error":{"message":"temperature must be between 0 and 2"}}'],
    [400, '{"error":{"message":"Unsupported parameter: max_tokens"}}'],
    [400, '{"error":{"message":"rate limit exceeded","request":{"temperature":0.2}}}'],
    [401, unsupported], [429, unsupported], [500, unsupported],
]) {
    result = await run(original, status, message);
    assert.equal(result.sent.length, 1);
    assert.equal(await result.response.text(), message);
}
result = await run(expected, 400, unsupported);
assert.equal(result.sent.length, 1);

result = await run(original, 400, unsupported, 400);
assert.equal(result.sent.length, 2);
assert.equal(result.response.status, 400);

const gemini = {contents: [], generationConfig: {temperature: 0.8, maxOutputTokens: 1000}};
result = await run(gemini, 422, 'Unsupported parameter: temperature');
assert.deepEqual(result.sent[1], {contents: [], generationConfig: {maxOutputTokens: 1000}});

const controller = new AbortController();
let calls = 0;
const cancelled = await fetchWithTemperatureFallback(JSON.stringify(original), async () => {
    calls++;
    controller.abort();
    return new Response(unsupported, {status:400});
}, controller.signal);
assert.equal(calls, 1);
assert.equal(await cancelled.text(), unsupported);

console.log("Temperature fallback: exact relay rejection, streaming body, other errors, nested settings, cancellation and single retry passed.");

// Exercise the actual shared chat transport, including its server-proxy envelope.
// Node's native TS loader needs the explicit extension used by these test imports.
const { registerHooks } = await import("node:module");
const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
        return nextResolve(specifier === "./llm-temperature-fallback" ? specifier + ".ts" : specifier, context);
    },
});
const { fetchLlmPayload } = await import("../lib/llm-http.ts");
hook.deregister();
const nativeFetch = globalThis.fetch;
try {
    for (const serverProxy of [false, true]) {
        const sent = [];
        const headers = { Authorization: "Bearer test", "Content-Type": "application/json" };
        const url = "https://example.invalid/v1/chat/completions";
        const signal = new AbortController().signal;
        globalThis.fetch = async (target, init) => {
            sent.push({target, init});
            return sent.length === 1 ? new Response(unsupported, {status:400}) : new Response("OK");
        };
        const response = await fetchLlmPayload({url, headers, body:original, serverProxy}, {signal});
        assert.equal(await response.text(), "OK");
        assert.equal(sent.length, 2);
        for (const request of sent) {
            assert.equal(request.target, serverProxy ? "/api/llm-proxy" : url);
            assert.equal(request.init.signal, signal);
        }
        const second = JSON.parse(sent[1].init.body);
        if (serverProxy) {
            assert.equal(second.url, url);
            assert.deepEqual(second.headers, headers);
            assert.deepEqual(JSON.parse(second.body), expected);
        } else {
            assert.deepEqual(sent[1].init.headers, headers);
            assert.deepEqual(second, expected);
        }
    }
} finally {
    globalThis.fetch = nativeFetch;
}
console.log("Shared chat transport: direct request and server-proxy envelope passed.");
