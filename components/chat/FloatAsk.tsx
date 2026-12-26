"use client";

import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { buildSimpleLLMRequest, extractLLMContent, stripReasoningMarkup } from "@/lib/api-helpers";
import { readChatResponse } from "@/lib/sse-json";
import { fetchWithSamplingFallback } from "@/lib/llm-temperature-fallback";
import type { Character } from "@/lib/character-types";
import AnonymousBox from "./AnonymousBox";
import { roleNote } from "./ask-role";

export default function FloatAsk({ character, open, setOpen, share }: {
  character: Character; open: boolean; setOpen: (value: boolean) => void; share: (value: string) => void;
}) {
  return <AnonymousBox scope={"float:" + character.id} name={character.name} open={open}
    show={() => setOpen(true)} close={() => setOpen(false)} share={share}
    request={async (system, question) => {
      const slot = resolveBinding(loadBindingConfig(), character.id, "chat");
      const config = loadApiConfigs().find(c => c.id === slot.apiConfigId);
      if (!config) throw Error();
      const role = roleNote(["性格：" + (character.personality || ""), character.persona, character.briefPersona].join("\n"));
      // Use the normal provider adapters without sending this exchange to the chat API log.
      const req = buildSimpleLLMRequest(config, [
        { role: "system", content: system + "\n角色参考（仅供语气与感情经历）：" + role },
        { role: "user", content: question },
      ]);
      if (!req) throw Error();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90000);
      try {
        const response = await fetchWithSamplingFallback(req.body, body =>
          fetch(req.url, { method: "POST", headers: req.headers, body, signal: controller.signal }),
          controller.signal, { configId: config.id, url: req.url, providerKind: req.providerKind });
        if (!response.ok) throw Error();
        return stripReasoningMarkup(extractLLMContent(await readChatResponse(response, req.providerKind), config.provider) || "");
      } finally { clearTimeout(timer); }
    }} />;
}
