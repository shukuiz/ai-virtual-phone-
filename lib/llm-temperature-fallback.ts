// Sampling compatibility for model-specific 400/422 rejections.
// Only change explicitly rejected sampling fields. Never replay a successful
// response, alter messages/tools/token limits, or modify the saved preset.

type JsonObject = Record<string, unknown>;
const aliases = {
    temperature: ["temperature"],
    top_p: ["top_p", "topP"],
    top_k: ["top_k", "topK"],
    min_p: ["min_p", "minP"],
    top_a: ["top_a", "topA"],
    repetition_penalty: ["repetition_penalty", "repetitionPenalty"],
    frequency_penalty: ["frequency_penalty", "frequencyPenalty"],
    presence_penalty: ["presence_penalty", "presencePenalty"],
} as const;
type Parameter = keyof typeof aliases;
type Action = "omit" | "one";
type Rules = Partial<Record<Parameter, Action>>;
type Entry = { expires: number; rules: Rules };
type Rejection = { parameter: Parameter; action: Action; remember: boolean };
const parameters = Object.keys(aliases) as Parameter[];
const TTL = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 96;
const STORAGE_KEY = "float.sampling-compat.v1";
const memory = new Map<string, Entry>();

export type SamplingCompatibilityScope = {
    configId?: string;
    url: string;
    providerKind?: string;
};

function object(value: unknown): JsonObject | undefined {
    return value && typeof value === "object" && !Array.isArray(value)
        ? value as JsonObject : undefined;
}

function parseBody(text: string): JsonObject | undefined {
    try { return object(JSON.parse(text)); } catch { return undefined; }
}

function has(obj: JsonObject, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

function applyRule(body: JsonObject, parameter: Parameter, action: Action): boolean {
    let changed = false;
    for (const target of [body, object(body.generationConfig), object(body.generation_config)]) {
        if (!target) continue;
        for (const key of aliases[parameter]) {
            if (!has(target, key)) continue;
            if (action === "omit") {
                delete target[key];
                changed = true;
            } else if (target[key] !== 1) {
                target[key] = 1;
                changed = true;
            }
        }
    }
    return changed;
}

function validateEntry(value: unknown): Entry | undefined {
    const entry = object(value);
    const raw = object(entry?.rules);
    if (!entry || typeof entry.expires !== "number" || !Number.isFinite(entry.expires) ||
        entry.expires <= Date.now() || entry.expires > Date.now() + TTL || !raw) return undefined;
    const rules: Rules = {};
    for (const p of parameters) {
        const action = raw[p];
        if (action === "omit" || (p === "temperature" && action === "one")) rules[p] = action;
    }
    return { expires: entry.expires, rules };
}

function readStorage(): Record<string, unknown> {
    try { return parseBody(localStorage.getItem(STORAGE_KEY) || "{}") ?? {}; } catch { return {}; }
}

// The persisted key is an opaque digest. Do not include API keys, Authorization
// headers, user information, or query parameters (Gemini keys may be in the URL).
// Scope restrictions to the API config, endpoint, model and relevant request mode.
async function cacheKey(body: JsonObject, scope?: SamplingCompatibilityScope):
    Promise<{key: string; persistent: boolean} | undefined> {
    if (!scope?.configId) return;
    let endpoint: string;
    try {
        const url = new URL(scope.url);
        endpoint = url.origin + url.pathname;
    } catch { return; }
    const model = typeof body.model === "string" ? body.model : "";
    const gen = object(body.generationConfig) ?? object(body.generation_config);
    const value = JSON.stringify([
        scope.configId, scope.providerKind, endpoint, model,
        body.thinking, body.reasoning, body.reasoning_effort, body.enable_thinking,
        gen?.thinkingConfig ?? gen?.thinking_config,
        object(body.extra_body)?.thinking, object(body.extra_body)?.enable_thinking,
        body.stream === true, Array.isArray(body.tools) && body.tools.length > 0,
    ]);
    try {
        const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
        return { key: Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join(""), persistent: true };
    } catch {
        // Older/insecure browser contexts still learn in memory.
        return { key: value, persistent: false };
    }
}

function readLearned(scope: {key: string; persistent: boolean}): Entry | undefined {
    const cached = validateEntry(memory.get(scope.key));
    if (cached) return cached;
    memory.delete(scope.key);
    return scope.persistent ? validateEntry(readStorage()[scope.key]) : undefined;
}

function saveLearned(scope: {key: string; persistent: boolean}, rules: Rules) {
    const existing = readLearned(scope);
    const entry: Entry = {expires: Date.now() + TTL, rules: {...existing?.rules, ...rules}};
    memory.delete(scope.key);
    memory.set(scope.key, entry);
    while (memory.size > MAX_ENTRIES) memory.delete(memory.keys().next().value!);
    if (!scope.persistent) return;
    try {
        const entries = Object.entries({...readStorage(), [scope.key]: entry})
            .flatMap(([key, value]) => {
                const valid = /^[a-f0-9]{64}$/.test(key) ? validateEntry(value) : undefined;
                return valid ? [[key, valid] as const] : [];
            })
            .sort((a, b) => b[1].expires - a[1].expires)
            .slice(0, MAX_ENTRIES);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
        // Quota/private browsing: the bounded in-memory cache still works.
    }
}

function rejections(raw: string): Rejection[] {
    const payload = parseBody(raw);
    const details = object(payload?.error) ?? payload;
    const named = typeof details?.param === "string" ? details.param
        : typeof details?.parameter === "string" ? details.parameter : "";
    const code = typeof details?.code === "string" ? details.code.toLowerCase() : "";
    const structured = /^(?:unsupported|unknown|unrecognized|deprecated)_parameter$/.test(code);
    const errorText = typeof details?.message === "string" ? details.message
        : typeof payload?.error === "string" ? payload.error : payload ? "" : raw;
    const msg = errorText.toLowerCase().replace(/[\x60'"]/g, "").replace(/\s+/g, " ");
    const conditional = /\b(?:when|unless|if|while|because|depending on)\b/.test(msg);
    const result: Rejection[] = [];
    for (const p of parameters) {
        const name = "(?:" + aliases[p].map(a => a.toLowerCase()).join("|") + ")";
        const parameter = "\\b" + name + "\\b";
        const prefix = "(?:(?:body|generationconfig|generation_config|request)\\s*\\.\\s*)?";
        const direct = new RegExp(parameter + "(?:\\s+(?:parameter|field|setting))?\\s*[:=]?\\s*(?:" +
            "(?:(?:is|are|was|has been)\\s+)?(?:deprecated|unsupported|(?:not|no longer) (?:supported|allowed|permitted|recognized|available|accepted)|not a valid (?:parameter|field)|unknown parameter|unrecognized parameter|disallowed)\\b|" +
            "(?:does not|doesnt|do not|cannot|cant)\\s+support\\b|(?:cannot|cant)\\s+be\\s+(?:set|specified)\\b|must be omitted\\b|" +
            "only\\s+(?:supports?\\s+)?(?:the\\s+)?default\\b|must\\s+(?:use|be)\\s+(?:the\\s+)?default\\b)");
        const preceding = new RegExp("\\b(?:" +
            "(?:unsupported|unknown|unrecognized|deprecated|disallowed)\\s+(?:(?:request\\s+)?(?:parameter|field|argument|setting|name)\\s*)?[:=]?\\s*|" +
            "(?:does not|doesnt|do not|cannot|cant)\\s+support\\s+(?:(?:the|non-default|custom|explicit)\\s+){0,3}(?:parameter\\s+)?|" +
            "(?:invalid json payload received[.:]?\\s*)?unknown name\\s*[:=]?\\s*)" + prefix + parameter);
        const onlyOne = p === "temperature" && new RegExp(parameter + "\\s+may only be set to 1(?:\\.0+)?(?![\\d.])").test(msg);
        const known = structured && new RegExp("^" + prefix + name + "$", "i").test(named);
        // A named parameter and specific error code are stronger evidence than
        // incidental mentions of other parameters in the message.
        if (onlyOne) result.push({parameter:p, action:"one", remember:!conditional || /\b(?:thinking|adaptive)\b/.test(msg)});
        else if (known || direct.test(msg) || preceding.test(msg)) {
            result.push({parameter:p, action:"omit", remember:!conditional});
        }
    }
    return result;
}

export async function fetchWithSamplingFallback(
    body: string,
    send: (body: string) => Promise<Response>,
    signal?: AbortSignal,
    scope?: SamplingCompatibilityScope,
): Promise<Response> {
    const parsed = parseBody(body);
    if (!parsed) return send(body);
    const key = await cacheKey(parsed, scope);
    let wire = body;
    let changed = false;
    if (key) {
        const learned = readLearned(key)?.rules;
        if (learned) for (const p of parameters) {
            const action = learned[p];
            if (action && applyRule(parsed, p, action)) changed = true;
        }
    }
    if (changed) wire = JSON.stringify(parsed);

    const confirmed: Rules = {};
    // Eight supported sampling parameters plus one temperature-to-1 attempt.
    // Every retry must actually change the body and follow an HTTP rejection.
    for (let attempt = 0; ; attempt++) {
        const response = await send(wire);
        if (response.ok) {
            if (key && Object.keys(confirmed).length && !signal?.aborted) saveLearned(key, confirmed);
            return response;
        }
        if ((response.status !== 400 && response.status !== 422) || signal?.aborted ||
            attempt >= parameters.length + 1) return response;
        let description: string;
        try { description = await response.clone().text(); } catch { return response; }
        if (signal?.aborted) return response;
        let retry = false;
        for (const {parameter, action, remember} of rejections(description)) {
            if (!applyRule(parsed, parameter, action)) continue;
            retry = true;
            if (remember) confirmed[parameter] = action;
            else delete confirmed[parameter];
        }
        if (!retry) return response;
        wire = JSON.stringify(parsed);
        void response.body?.cancel().catch(() => {});
    }
}

// Preserve the old entry point for existing consumers of this module.
export const fetchWithTemperatureFallback = fetchWithSamplingFallback;
