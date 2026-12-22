/**
 * A limited Tavern Helper adapter running inside the existing Mixology worker sandbox.
 * The adapter exposes only the current turn and per-material/per-session variables.
 * No external network, DOM, plugin APIs, or global/character/preset variable stores.
 */
export function adaptTavernScript(source: string): string | null {
    if (!/\b(?:eventOn|eventOnce)\s*\(/.test(source) || /^\s*(?:import|export)\s/m.test(source)) return null;
    return `
(function () {
  var listeners = {};
  var context = null;
  var variables = {};
  var currentMessage = null;
  var tavern_events = {
    CHAT_CHANGED: "chat_changed", MESSAGE_SENT: "message_sent", MESSAGE_RECEIVED: "message_received"
  };
  function eventOn(name, handler) {
    if (typeof handler !== "function") throw Error("Invalid event listener");
    var list = listeners[name] || (listeners[name] = []);
    list.push({handler: handler, once: false});
    return { stop: function () { listeners[name] = list.filter(function (item) { return item.handler !== handler; }); } };
  }
  function eventOnce(name, handler) {
    var handle = eventOn(name, handler);
    listeners[name][listeners[name].length - 1].once = true;
    return handle;
  }
  function getVariables(option) {
    if (option && option.type && !["chat", "script"].includes(option.type)) throw Error("Unsupported variable scope");
    return JSON.parse(JSON.stringify(variables));
  }
  function replaceVariables(value, option) {
    getVariables(option);
    variables = JSON.parse(JSON.stringify(value || {}));
  }
  function insertOrAssignVariables(value, option) {
    replaceVariables(Object.assign(getVariables(option), value), option);
  }
  function getLastMessageId() { return currentMessage ? currentMessage.message_id : -1; }
  function getCurrentMessageId() { return getLastMessageId(); }
  function getChatMessages(id) {
    if (!currentMessage || (id !== undefined && id !== -1 && id !== currentMessage.message_id)) return [];
    return [Object.assign({}, currentMessage)];
  }
  async function setChatMessages(messages) {
    for (var item of messages || []) {
      if (!currentMessage || (item.message_id !== -1 && item.message_id !== currentMessage.message_id)) continue;
      if (typeof item.message === "string") currentMessage.message = item.message;
    }
  }
  ${source}
  async function dispatch(name, ctx, role, text) {
    context = ctx;
    try { variables = JSON.parse(ctx.store.tavernVariables || "{}"); } catch (_) { variables = {}; }
    currentMessage = role ? { message_id: ctx.turnCount * 2 + (role === "assistant" ? 1 : 0), role: role, name: role === "assistant" ? ctx.charName : ctx.userName, message: text || "" } : null;
    var queue = (listeners[name] || []).slice();
    listeners[name] = queue.filter(function (item) { return !item.once; });
    for (var item of queue) await item.handler(getLastMessageId());
    var store = Object.assign({}, ctx.store, {tavernVariables: JSON.stringify(variables)});
    return currentMessage ? { text: currentMessage.message, store: store } : {store: store};
  }
  self.onSessionStart = function (ctx) { return dispatch(tavern_events.CHAT_CHANGED, ctx); };
  self.onBeforeSend = function (ctx) { return dispatch(tavern_events.MESSAGE_SENT, ctx, "user", ctx.text); };
  self.onRawReply = async function (ctx) {
    var result = await dispatch(tavern_events.MESSAGE_RECEIVED, ctx, "assistant", ctx.raw);
    return {raw: result.text, store: result.store};
  };
})();
`;
}
