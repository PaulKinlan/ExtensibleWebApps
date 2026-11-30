// The `device-model` service: the language model some browsers carry
// themselves. Chrome has one behind its Prompt API: it runs on the person's
// computer, so there is no key to give, nothing to pay, and nothing leaves the
// device. A plugin needs `device-model` to ask it; any plugin may ask whether it is there:
//
//   const { state } = await ctx.call("device-model", "state");   // "available", "downloadable", "downloading" or "unavailable"
//   const { text } = await ctx.call("device-model", "prompt", { system, turns: [{ role: "user", content: "Hello" }] });
//
// Most plugins should ask through `llm` instead, which is the same whoever
// makes the model: std/llm/chrome.js puts this one behind it, as a model
// beside the vendors', offered only where the browser has it.
//
// The browser's API is in pages and not in workers, where this kernel and
// every plugin run, so the asking is a bridge (src/host/bridges/device-model.ts)
// to a tab: the one the person is in, else any with the plugin's app, else any
// tab, since the model is the browser's and the same in each. A space's server
// has no browser, so there it is "unavailable".
//
// A kernel module (docs/layers.md): a site that lists `device-model` in kernel.json has it.

import type { Host } from "../../src/kernel/hosts";
import { service, type ModuleKernel } from "../../src/kernel/modules";
import type { ServiceProvider } from "../../src/kernel/remote";
import type { Dispatch } from "../../src/shared/protocol";
import { methods as described } from "./module.json";

/** The most text in one request: far more than the model reads at once, and well under what a message to a tab may carry. */
const MAX = 400_000;
const ROLES = ["system", "user", "assistant"];

const make = (kernel: ModuleKernel): ServiceProvider => {
  const { hosts, apps } = kernel;
  /** The tab to ask in: the one the person acted in (an action's trace starts with its tab), else one with the plugin's app, else any. */
  const tabFor = (instance: string, dispatch: Dispatch): Host | undefined => {
    if (hosts.mode === "server") return undefined;
    const [id, tab] = instance.split("@");
    const from = dispatch.trace?.split("-")[0];
    return hosts.list.find((h) => h.tab === (tab ?? from)) ?? hosts.list.find((h) => apps.linkedBy(h.tab)?.includes(id)) ?? hosts.list[0];
  };

  return {
    description: "The language model the browser carries itself (Chrome's built-in model): no key, and nothing leaves the device. Most plugins ask through llm instead.",
    // What each method takes and gives is in module.json beside this file: a list of tools reads it there, without starting this code (std/tools/described.ts).
    // `state` has no `params` there: with them, a method that needs no permission would be a tool every agent is handed (std/tools).
    methods: described["device-model"],
    capability: (method) => (method === "state" ? undefined : "device-model"),
    async call(instance, method, args, dispatch) {
      const host = tabFor(instance, dispatch);
      if (method === "state") {
        if (!host) return { state: "unavailable", progress: 0 };
        return hosts.bridge("device-model", "state", [], dispatch, host);
      }
      if (method !== "prompt") throw new Error(`device-model.${method} is not a method`);
      if (!host) throw new Error(hosts.mode === "server" ? "A space's server has no browser, so no built-in model. Use a model with a key there." : "No tab is open to ask the browser's model in");
      const request = (args[0] ?? {}) as { system?: unknown; turns?: unknown; schema?: unknown };
      const turns = request.turns;
      if (!Array.isArray(turns) || !turns.length || turns.some((t) => !t || typeof t !== "object" || !ROLES.includes(t.role) || typeof t.content !== "string")) {
        throw new Error("device-model.prompt takes { turns: [{ role, content }] }, with role user or assistant and content text");
      }
      if (turns[turns.length - 1].role !== "user") throw new Error("The last turn is the person's (role user)");
      if (request.system !== undefined && typeof request.system !== "string") throw new Error("system is text");
      if (request.schema !== undefined && (!request.schema || typeof request.schema !== "object")) throw new Error("schema is a JSON Schema object");
      const sent = { ...(request.system ? { system: request.system } : {}), turns: turns.map((t) => ({ role: t.role, content: t.content })), ...(request.schema ? { schema: request.schema } : {}) };
      if (JSON.stringify(sent).length > MAX) throw new Error("That is more than the browser's built-in model can read at once. Ask something shorter, or pick a larger model.");
      return hosts.bridge("device-model", "prompt", [sent], dispatch, host);
    },
  };
};

export default service("device-model", make);
