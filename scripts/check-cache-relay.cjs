// Run with node scripts/check-cache-relay.cjs. No API or browser storage needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const modules = new Map([["./api-log-store",{}],["./llm-temperature-fallback",{}]]);
let prefs = {};
function load(id) {
    if (modules.has(id)) return modules.get(id);
    const code = ts.transpileModule(fs.readFileSync("lib/"+id+".ts","utf8"),{
        compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
    }).outputText;
    const out = {};
    modules.set(id,out);
    new Function("exports","require","localStorage",code)(out,load,{getItem:()=>JSON.stringify(prefs)});
    return out;
}
async function test() {
    const api = load("./api-helpers");
    const adapter = load("./llm-provider-adapter");
    const {readChatResponse} = load("./sse-json");
    const {summaryWindow,summaryRef,applySummaryWindow} = load("./summary-window");
    const {diagnosis} = load("./cache-metrics");
    const original = {provider:"Anthropic",apiKey:"test",baseUrl:"https://relay.invalid/v1",defaultModel:"demo"};
    const native = {...original,anthropicRelay:"native"};
    const messages = [{role:"system",content:"a".repeat(4096)},{role:"user",content:"hi"}];
    assert.equal(api.buildSimpleLLMRequest(original,messages).url,original.baseUrl+"/chat/completions");
    assert.equal(api.buildSimpleLLMRequest({...original,baseUrl:""},messages).url,"https://api.anthropic.com/v1/messages");
    assert.equal(api.buildSimpleLLMRequest({...native,provider:"Custom"},messages).headers.Authorization,"Bearer test");
    for(const suffix of ["","/v1/","/v1/messages","/v1/messages/"]) {
        const config={...native,baseUrl:"https://relay.invalid"+suffix};
        for(const req of [api.buildSimpleLLMRequest(config,messages),adapter.buildProviderRequest(config,null,messages,{stream:true})]) {
            assert.equal(req.url,original.baseUrl+"/messages");
            assert.equal(req.headers["x-api-key"],"test");
            assert.ok(!req.headers.Authorization);
        }
    }
    const body=adapter.buildProviderRequest(native,null,messages).body;
    assert.equal(body.thinking,undefined);
    const claude={...native,defaultModel:"claude-opus-4-6",requestThoughtSummary:true};
    const gemini={...original,provider:"Google",defaultModel:"gemini-2.5-pro",requestThoughtSummary:true};
    for (const stream of [false,true]) {
        const build = cfg=>adapter.buildProviderRequest(cfg,null,messages,{stream}).body;
        assert.deepEqual(build(claude).thinking,{type:"adaptive",display:"summarized"});
        assert.equal(build(claude).temperature,undefined);
        assert.equal(build({...claude,provider:"Custom"}).thinking,undefined);
        assert.equal(build(gemini).generationConfig.thinkingConfig.includeThoughts,true);
        assert.equal(build({...gemini,requestThoughtSummary:false}).generationConfig.thinkingConfig,undefined);
        assert.equal(build(native).thinking,undefined);
    }
    assert.equal(adapter.parseProviderResponse("gemini",{candidates:[{content:{parts:[
        {thought:true,text:"summary"},{text:"answer"}]}}]}).reasoning,"summary");
    assert.equal(adapter.parseProviderStreamDelta("anthropic",{type:"content_block_delta",
        delta:{type:"thinking_delta",thinking:"summary"}}).reasoning,"summary");
    assert.equal(body.system[0].cache_control.type,"ephemeral");
    const merged = adapter.toLlmRequestMessages([{role:"system",content:"a".repeat(4096)+"\n\nnow",
        _debugMeta:{systemParts:[{marker:"charDescription",size:4096},{marker:"timeContext",size:3}]}},messages[1]]);
    const split = adapter.buildProviderRequest(native,null,merged);
    assert.equal(split.body.system[0].text,"a".repeat(4096));
    assert.equal(split.body.system.map(p=>p.text).join(""),merged[0].content);
    assert.equal(split.messagesForLog[1].marker,"timeContext");
    assert.ok(!JSON.stringify(split.body).includes("systemParts"));
    assert.equal(adapter.debugMessagesFromRequest(split)[0].content,"a".repeat(4096));
    merged[0].marker = "combined | summary-window:36";
    merged[1].marker = "History [0]";
    const compat = adapter.buildProviderRequest(original,null,merged);
    assert.match(compat.messagesForLog[0].marker,/summary-window:36/);
    assert.equal(adapter.debugMessagesFromRequest(compat).at(-1).marker,"History [0]");
    prefs.stable=false;
    assert.equal(adapter.buildProviderRequest(native,null,messages).body.system,messages[0].content);
    const events=[
        {type:"message_start",message:{usage:{input_tokens:20,cache_read_input_tokens:60,cache_creation_input_tokens:20}}},
        {type:"content_block_start",index:0,content_block:{type:"text",text:""}},
        {type:"content_block_delta",index:0,delta:{type:"text_delta",text:"收到"}},
        {type:"content_block_stop",index:0},
        {type:"content_block_start",index:1,content_block:{type:"tool_use",name:"demo",id:"abc",input:{}}},
        {type:"content_block_delta",index:1,delta:{type:"input_json_delta",partial_json:'{"x":'}},
        {type:"content_block_delta",index:1,delta:{type:"input_json_delta",partial_json:"42}"}},
        {type:"content_block_stop",index:1},
        {type:"message_delta",delta:{stop_reason:"tool_use"},usage:{output_tokens:4}},
        {type:"message_stop"}
    ];
    const read = frames=>readChatResponse(new Response(frames.map(f=>"event: "+f.type+"\r\ndata: "+JSON.stringify(f)).join("\r\n\r\n")),"anthropic");
    const full=await read(events);
    assert.equal(api.extractLLMContent(full),"收到");
    const result=adapter.parseProviderResponse("anthropic",full);
    assert.equal(result.usage.prompt_tokens,100);
    assert.equal(result.usage.cached_tokens,60);
    assert.equal(result.usage.cache_write_tokens,20);
    assert.equal(result.usage.total_tokens,104);
    assert.equal(result.toolCalls[0].args.x,42);
    assert.equal(adapter.parseProviderStreamDelta("anthropic",full).toolCallDeltas[0].args.x,42);
    assert.equal(adapter.parseProviderStreamDelta("anthropic",events[2]).content,"收到");
    await assert.rejects(read(events.slice(0,-1)),/不完整/);
    await assert.rejects(read([{type:"error"}]),/错误/);
    for(const c of [0,undefined,15]) {
        const usage=adapter.parseProviderResponse("openai-compatible",{usage:{prompt_tokens:20,cached_tokens:c}}).usage;
        assert.equal(usage.cached_tokens,c);
        assert.match(diagnosis({usage},[]),c===undefined?/未提供/:c===0?/没有读到/:/75.0%/);
    }
    const rows=Array.from({length:12},(_,i)=>({id:"id"+i,sessionId:"one",role:i%2?"assistant":"user",content:"msg"+i}));
    const mem={content:"summary",metadata:{summarySource:"chat",summaryRefs:rows.slice(0,10).map(summaryRef),
        summaryText:summaryRef({role:"summary",content:"summary"}).signature}};
    const window=(r=rows,s="chat")=>summaryWindow([mem],r,s);
    assert.equal(window(),undefined);
    prefs.followSummary=true;
    assert.equal(window().ids.size,5);
    assert.equal(window(rows,"story"),undefined);
    for(const patch of [{sessionId:"other"},{content:"edited"},{isRetracted:true}])
        assert.equal(window([{...rows[0],...patch},...rows.slice(1)]),undefined);
    assert.equal(window(rows.slice(1)),undefined);
    assert.equal(summaryWindow([],rows,"chat"),undefined);
    const input={summaryWindow:window(),history:rows,unifiedRecentItems:rows.map((_,historyIndex)=>({kind:"history",historyIndex}))};
    const build=text=>i=>[{content:text},...i.unifiedRecentItems.map(x=>({content:i.history[x.historyIndex].content}))];
    assert.equal(applySummaryWindow(input,build("summary"))[1].content,"msg5");
    assert.equal(applySummaryWindow(input,build("hidden"))[1].content,"msg0");
    assert.equal(input.unifiedRecentItems.length,12);
    prefs.enabled=false;
    assert.equal(window(),undefined);
    console.log("Relay, cache usage and summary window checks passed");
}
test().catch(e=>{console.error(e);process.exitCode=1;});
