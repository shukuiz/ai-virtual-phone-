// Some model gateways reject explicitly supplied sampling temperatures.
// Retry only a rejected HTTP request that specifically identifies this parameter;
// normal generation, other parameters, and all other errors remain unchanged.

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | undefined {
    return value && typeof value === "object" && !Array.isArray(value)
        ? value as JsonObject
        : undefined;
}

function bodyWithoutTemperature(body: string): string | undefined {
    try {
        const parsed = object(JSON.parse(body));
        if (!parsed) return undefined;
        const generationConfig = object(parsed.generationConfig);
        const hasRoot = Object.prototype.hasOwnProperty.call(parsed, "temperature");
        const hasNested = !!generationConfig && Object.prototype.hasOwnProperty.call(generationConfig, "temperature");
        if (!hasRoot && !hasNested) return undefined;
        if (hasRoot) delete parsed.temperature;
        if (hasNested && generationConfig) delete generationConfig.temperature;
        return JSON.stringify(parsed);
    } catch {
        return undefined;
    }
}

function rejectsTemperature(raw: string): boolean {
    let message = raw;
    try {
        const payload = object(JSON.parse(raw));
        if (payload) {
            const error = object(payload.error);
            const details = error ?? payload;
            const param = details.param;
            const code = details.code;
            if (param === "temperature" && typeof code === "string" &&
                /^(unsupported_parameter|unknown_parameter)$/.test(code)) return true;
            message = typeof details.message === "string" ? details.message
                : typeof payload.error === "string" ? payload.error : "";
        }
    } catch {
        // Some relays respond with plain-text errors.
    }
    return /\btemperature\b/i.test(message) &&
        /(?:\bmay only be set to 1\b|\b(?:does not|doesn't|do not|cannot|can't) support\b|\b(?:not supported|unsupported|not allowed|not permitted|unknown parameter|unrecognized parameter)\b|\bonly (?:supports? )?(?:the )?default\b|\bmust (?:use|be) (?:the )?default\b|\bcannot be (?:set|specified)|\bmust be omitted\b)/i.test(message);
}

export async function fetchWithTemperatureFallback(
    body: string,
    send: (body: string) => Promise<Response>,
    signal?: AbortSignal,
): Promise<Response> {
    const response = await send(body);
    if ((response.status !== 400 && response.status !== 422) || signal?.aborted) return response;
    let retryBody = bodyWithoutTemperature(body);
    if (retryBody === undefined) return response;

    // Inspect a clone so unrelated error responses remain readable by the caller.
    let description: string;
    try {
        description = await response.clone().text();
    } catch {
        return response;
    }
    if (signal?.aborted || !rejectsTemperature(description)) return response;
    if (/\btemperature\b[\x60'"]?\s+may only be set to 1\b/i.test(description)) {
        const original = JSON.parse(body);
        const target = "temperature" in original ? original : original.generationConfig;
        if (target.temperature === 1) return response;
        target.temperature = 1;
        retryBody = JSON.stringify(original);
    }
    // No generated output has been accepted. Retry exactly once with server defaults.
    void response.body?.cancel().catch(() => {});
    return send(retryBody);
}
