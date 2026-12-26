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


// Multiple rejected sampling fields may surface one at a time. Preserve tools,
// messages, stream configuration and output token caps exactly.
const screenshotError = JSON.stringify({error:{message:"\x60top_p\x60 is deprecated for this model.",type:"server_error"}});
const thinkingError = JSON.stringify({error:{message:"\x60temperature\x60 may only be set to 1 when thinking is enabled or in adaptive mode.",type:"server_error"}});
const all = {...original, top_p:0.89, top_k:40, min_p:0.12, top_a:0.25, frequency_penalty:0.1, presence_penalty:0.3, repetition_penalty:1.1};
const {fetchWithSamplingFallback} = await import("../lib/llm-temperature-fallback.ts");
const storage = new Map();
Object.defineProperty(globalThis, "localStorage", {
    configurable:true,
    value:{getItem:key=>storage.get(key) ?? null,setItem:(key,value)=>storage.set(key,value)},
});
const scope = {configId:"test-config",url:"https://relay.invalid/v1/chat/completions?key=DO_NOT_STORE",providerKind:"openai-compatible"};
async function sequence(payload, steps, scopeArg, fallback = fetchWithSamplingFallback, signal) {
    const sent = [];
    const response = await fallback(JSON.stringify(payload), async body => {
        sent.push(JSON.parse(body));
        const step = steps[sent.length - 1] ?? [200,"OK"];
        return new Response(step[1],{status:step[0]});
    },signal,scopeArg);
    return {sent,response};
}
result = await sequence(all, [
    [400,thinkingError],
    [400,screenshotError],
    [422,JSON.stringify({error:{param:"top_k",code:"unsupported_parameter",message:"Invalid parameter"}})],
    [400,"Unsupported parameter: min_p"],
    [400,"top_a is no longer supported"],
    [400,"frequency_penalty must be omitted"],
    [400,"Unknown field: presence_penalty"],
    [400,"repetition_penalty is not allowed"],
],scope);
assert.equal(result.sent.length,9);
assert.deepEqual(result.sent.at(-1),{...expected,temperature:1});
assert.equal(await result.response.text(),"OK");
assert.deepEqual(all,{...original,top_p:0.89,top_k:40,min_p:0.12,top_a:0.25,frequency_penalty:0.1,presence_penalty:0.3,repetition_penalty:1.1});

result = await sequence(all,[],scope);
assert.deepEqual(result.sent,[{...expected,temperature:1}]);
const persisted = [...storage.values()].join("");
assert(persisted.length>0);
assert(!persisted.includes("DO_NOT_STORE"));
assert(!persisted.includes("你好"));
assert(!persisted.includes("relay.invalid"));
assert(!persisted.includes(original.model));

// Import a fresh module to simulate reopening the app; durable rules still apply.
const fresh = (await import("../lib/llm-temperature-fallback.ts?reload=1")).fetchWithSamplingFallback;
result = await sequence(all,[],scope,fresh);
assert.deepEqual(result.sent,[{...expected,temperature:1}]);

for (const [payload, otherScope] of [
    [{...all,model:"other-model"},scope],
    [all,{...scope,configId:"other-config"}],
    [all,{...scope,url:"https://other-relay.invalid/v1/chat/completions"}],
    [{...all,thinking:{type:"disabled"}},scope],
    [{...all,stream:false},scope],
    [{...all,tools:[]},scope],
]) {
    result = await sequence(payload,[],otherScope);
    assert.deepEqual(result.sent,[payload]);
}
// Never add fields disabled by the user's preset.
result = await sequence(expected,[],scope);
assert.deepEqual(result.sent,[expected]);

const nested = {contents:[{role:"user",parts:[{text:"hello"}]}],generationConfig:{temperature:0.7,topP:0.8,topK:40,maxOutputTokens:1024,thinkingConfig:{includeThoughts:true}}};
result = await sequence(nested,[
    [400,'Invalid JSON payload received. Unknown name "topP" at "generation_config": Cannot find field.'],
    [422,'Unsupported parameter: generationConfig.topK'],
]);
assert.deepEqual(result.sent.at(-1),{...nested,generationConfig:{temperature:0.7,maxOutputTokens:1024,thinkingConfig:{includeThoughts:true}}});
assert.equal(result.sent.length,3);

// No retry for unrelated failures, invalid ranges, ambiguous conflicts or success.
for (const [status,message] of [
    [400,'top_p must be between 0 and 1'],
    [400,'top_p and temperature cannot both be specified'],
    [400,'temperature may only be set to 1.5'],
    [400,'{"error":{"message":"Unsupported parameter: max_tokens"},"request":{"top_p":0.3}}'],
    [401,screenshotError],[429,screenshotError],[500,screenshotError],[200,screenshotError],
]) {
    result = await sequence(all,[[status,message]]);
    assert.deepEqual(result.sent,[all]);
    assert.equal(await result.response.text(),message);
}
// A repeated error for an already removed parameter doesn't spin.
result = await sequence(all,[[400,screenshotError],[400,screenshotError]]);
assert.equal(result.sent.length,2);
assert.equal(await result.response.text(),screenshotError);

// Learn only restrictions confirmed by a successful response.
const failedScope = {...scope,configId:"failed"};
result = await sequence(all,[[400,screenshotError],[429,"Rate limit"]],failedScope);
assert.equal(result.sent.length,2);
result = await sequence(all,[],failedScope);
assert.deepEqual(result.sent,[all]);
const conditionalScope = {...scope,configId:"conditional"};
result = await sequence(all,[[400,"top_p is not supported when a special sampling option is enabled"]],conditionalScope);
assert.equal(result.sent.length,2);
result = await sequence(all,[],conditionalScope);
assert.deepEqual(result.sent,[all]);

// Expiry allows automatic relearning if a model or relay changes its capabilities.
const realNow = Date.now;
try {
    Date.now = () => realNow() + 25*60*60*1000;
    result = await sequence(all,[],scope);
    assert.deepEqual(result.sent,[all]);
} finally { Date.now = realNow; }

const abort = new AbortController();
calls = 0;
const aborted = await fetchWithSamplingFallback(JSON.stringify(all),async body=>{
    calls++;
    if (calls===2) abort.abort();
    return new Response(calls===1 ? screenshotError : thinkingError,{status:400});
},abort.signal);
assert.equal(calls,2);
assert.equal(await aborted.text(),thinkingError);

console.log("Sampling fallback: sequential errors, exact screenshot, persistent cache, scope isolation, expiration, Gemini names, unchanged tools and presets, cancellation and unrelated errors passed.");


// The actual shared transport used by ordinary chat, streaming and tool calls
// passes the learned scope through both direct and proxy request envelopes.
try {
    for (const serverProxy of [false,true]) {
        const sent = [];
        const headers = {Authorization:"Bearer private-test-key","Content-Type":"application/json"};
        const url = "https://demo.invalid/v1/chat/completions";
        const signal = new AbortController().signal;
        const request = {url,headers,body:all,serverProxy,providerKind:"openai-compatible",samplingConfigId:"transport-"+serverProxy,messagesForLog:[]};
        globalThis.fetch = async (target,init)=>{
            const envelope = JSON.parse(init.body);
            const wire = serverProxy ? JSON.parse(envelope.body) : envelope;
            sent.push(wire);
            assert.equal(target,serverProxy?"/api/llm-proxy":url);
            assert.equal(init.signal,signal);
            if(serverProxy) {
                assert.equal(envelope.url,url);
                assert.deepEqual(envelope.headers,headers);
            }
            if("top_p" in wire) return new Response(screenshotError,{status:400});
            if(wire.temperature!==1) return new Response(thinkingError,{status:400});
            return new Response("OK");
        };
        assert.equal(await (await fetchLlmPayload(request,{signal})).text(),"OK");
        assert.equal(sent.length,3);
        assert.equal(await (await fetchLlmPayload(request,{signal})).text(),"OK");
        assert.equal(sent.length,4);
        const {top_p,...noTopP}=all;
        assert.deepEqual(sent.at(-1),{...noTopP,temperature:1});
        assert.strictEqual(request.body,all);
        assert.equal(all.temperature,0.2);
    }
    assert(![...storage.values()].join("").includes("private-test-key"));
} finally { globalThis.fetch = nativeFetch; }
console.log("Shared transport learns sampling restrictions for repeated direct and proxy calls.");


// The relay sometimes discards upstream details and returns only this Chinese
// validation message. Retry a reduced request once, preserving real chat limits.
const genericError = JSON.stringify({error:{
    message:"请求参数不符合规范，请检查参数后重试。 (request id: synthetic-test-123)",
    type:"server_error",
}});
const genericScope = {...scope,configId:"generic"};
result = await sequence(all,[[400,genericError]],genericScope);
assert.deepEqual(result.sent,[all,expected]);
assert.equal(await result.response.text(),"OK");
result = await sequence(all,[],genericScope);
assert.deepEqual(result.sent,[expected]);
result = await sequence(all,[],{...genericScope,configId:"other-generic"});
assert.deepEqual(result.sent,[all]);

// Repeated generic failures must stop, and unsuccessful adjustments must not
// enter the durable cache.
const genericFailed = {...scope,configId:"generic-failed"};
result = await sequence(all,[[400,genericError],[400,genericError]],genericFailed);
assert.deepEqual(result.sent,[all,expected]);
assert.equal(result.response.status,400);
result = await sequence(all,[],genericFailed);
assert.deepEqual(result.sent,[all]);
for (const [status,message] of [
    [401,genericError],[429,genericError],[500,genericError],
    [400,JSON.stringify({error:{message:"请求参数不符合规范，请检查参数后重试。",type:"invalid_api_key"}})],
    [400,JSON.stringify({error:{message:"请求参数不符合规范，请检查参数后重试。",type:"server_error",param:"model"}})],
    [400,JSON.stringify({error:{message:"请求参数不符合规范，请检查参数后重试。余额不足",type:"server_error"}})],
]) {
    result = await sequence(all,[[status,message]],{...scope,configId:"generic-unrelated"});
    assert.deepEqual(result.sent,[all]);
}
const genericAbort = new AbortController();
calls=0;
result = await fetchWithSamplingFallback(JSON.stringify(all),async ()=>{
    calls++;
    genericAbort.abort();
    return new Response(genericError,{status:400});
},genericAbort.signal,{...scope,configId:"generic-aborted"});
assert.equal(calls,1);
assert.equal(result.status,400);

// Only an explicit single-message connection test may drop an optional cap.
const probe = {model:original.model,messages:[{role:"user",content:"你好"}],max_tokens:4096};
const probeScope = {...scope,configId:"probe",connectionTest:true};
const {max_tokens,...minimalProbe}=probe;
for (const error of [genericError,JSON.stringify({error:{message:"Unsupported parameter: max_tokens"}})]) {
    result = await sequence(probe,[[400,error]],probeScope);
    assert.deepEqual(result.sent,[probe,minimalProbe]);
    assert.equal(await result.response.text(),"OK");
}
result = await sequence(probe,[],{...probeScope,connectionTest:false});
assert.deepEqual(result.sent,[probe]);
for (const [payload,testScope] of [
    [probe,{...probeScope,connectionTest:false}],
    [probe,{...probeScope,providerKind:"anthropic"}],
    [{...probe,stream:true},probeScope],
    [{...probe,tools:[{type:"function"}]},probeScope],
    [{...probe,messages:[...probe.messages,...probe.messages]},probeScope],
]) {
    result = await sequence(payload,[[400,genericError]],testScope);
    assert.deepEqual(result.sent,[payload]);
}
result = await sequence(probe,[[400,genericError],[400,genericError]],probeScope);
assert.deepEqual(result.sent,[probe,minimalProbe]);
assert.equal(result.response.status,400);

// Test the actual simple-call builder and transport used by connection tests
// and summaries, with only the unrelated IndexedDB logging module stubbed.
const simpleHook = registerHooks({
    resolve(specifier,context,nextResolve) {
        if(specifier === "./api-log-store") return {url:"data:text/javascript,export function pushApiLog(){}",shortCircuit:true};
        if(specifier === "./sse-json" || specifier === "./llm-temperature-fallback") return nextResolve(specifier+".ts",context);
        return nextResolve(specifier,context);
    },
});
const {buildSimpleLLMRequest,simpleLLMCall} = await import("../lib/api-helpers.ts");
simpleHook.deregister();
const config = {id:"integration-probe",provider:"Custom",baseUrl:"https://relay.invalid/v1",apiKey:"test",defaultModel:original.model};
const probeOptions = {connectionTest:true,max_tokens:4096};
assert.deepEqual(JSON.parse(buildSimpleLLMRequest(config,probe.messages,probeOptions).body),probe);
assert.equal(JSON.parse(buildSimpleLLMRequest(config,probe.messages,{}).body).temperature,0.7);
const nativeConfig = {...config,provider:"Anthropic",anthropicRelay:"native"};
assert.equal(JSON.parse(buildSimpleLLMRequest(nativeConfig,probe.messages,probeOptions).body).max_tokens,4096);
assert(!("temperature" in JSON.parse(buildSimpleLLMRequest(nativeConfig,probe.messages,probeOptions).body)));
const googleConfig = {...config,provider:"Google"};
const googleBody = JSON.parse(buildSimpleLLMRequest(googleConfig,probe.messages,probeOptions).body);
assert.deepEqual(googleBody.generationConfig,{maxOutputTokens:4096});
const reply = JSON.stringify({choices:[{message:{content:"你好！"},finish_reason:"stop"}]});
try {
    const sent = [];
    globalThis.fetch=async (url,init)=>{
        sent.push(JSON.parse(init.body));
        return sent.length===1?new Response(genericError,{status:400}):new Response(reply,{headers:{"Content-Type":"application/json"}});
    };
    const response=await simpleLLMCall(config,probe.messages,probeOptions);
    assert.equal(response.content,"你好！");
    assert.equal(response.usedDefaultOutputLimit,true);
    assert.deepEqual(sent,[probe,minimalProbe]);
    // Summarization still uses its requested output cap and normal temperature.
    sent.length=0;
    const summary=await simpleLLMCall(config,probe.messages,{temperature:0.7,max_tokens:4096});
    assert.equal(summary.content,"你好！");
    assert.equal(summary.usedDefaultOutputLimit,undefined);
    assert.deepEqual(sent,[{...probe,temperature:0.7},probe]);
    sent.length=0;
    globalThis.fetch=async (url,init)=>{
        sent.push(JSON.parse(init.body));
        return new Response(reply,{headers:{"Content-Type":"application/json"}});
    };
    await simpleLLMCall(config,probe.messages,{temperature:0.7,max_tokens:4096});
    assert.deepEqual(sent,[probe]);
} finally { globalThis.fetch=nativeFetch; }
console.log("Generic relay fallback: bounded retries, confirmed rules, protected caps, scope isolation, connection test and summary transport passed.");
