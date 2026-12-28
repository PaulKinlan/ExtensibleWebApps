// An account with no credit left (std/llm/anthropic.js, openai.js,
// gemini.js): the vendor answers with a sentence of its own, such as
// Google's "Your prepayment credits are depleted", which tells a person
// nothing to do. Each provider says instead what happened and what to try:
// add credit, or pick a different model. The same for a key that is asked
// too often. A small server on this computer stands in for the three
// vendors, answering as each really does.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const PORT = 4179;
const LOCAL = `localhost:${PORT}`;

/** Each vendor's own answer to an account with no credit, and to too many requests. */
const ANSWERS = {
  broke: {
    anthropic: [400, { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." } }],
    openai: [429, { error: { message: "You exceeded your current quota, please check your plan and billing details.", type: "insufficient_quota", code: "insufficient_quota" } }],
    gemini: [429, { error: { code: 429, message: "Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and billing.", status: "RESOURCE_EXHAUSTED" } }],
  },
  busy: {
    anthropic: [429, { type: "error", error: { type: "rate_limit_error", message: "This request would exceed your organization's rate limit of 50 requests per minute." } }],
    openai: [429, { error: { message: "Rate limit reached for requests per min.", type: "requests", code: "rate_limit_exceeded" } }],
    gemini: [429, { error: { code: 429, message: "Quota exceeded for quota metric 'Generate Content API requests per minute'.", status: "RESOURCE_EXHAUSTED" } }],
  },
};
const LISTS = { anthropic: { data: [{ id: "claude-opus-6" }] }, openai: { data: [{ id: "gpt-6-astra" }] }, gemini: { models: [{ name: "models/gemini-4-argon", supportedGenerationMethods: ["generateContent"] }] } };

function vendorSource(file, api, host) {
  return readFileSync(new URL(`../../std/llm/${file}`, import.meta.url), "utf8").replaceAll(api, `http://${LOCAL}${new URL(api).pathname.replace(/\/$/, "")}`).replaceAll(host, LOCAL);
}

export default async function ({ a, check, plugin, pluginLog }) {
  const server = createServer((req, res) => {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const vendor = req.url.startsWith("/v1beta") ? "gemini" : req.headers["x-api-key"] ? "anthropic" : "openai";
      // The list of models is given; the request for an answer is refused, as what was asked says.
      const [status, data] = req.method === "GET" ? [200, LISTS[vendor]] : ANSWERS[raw.includes("busy") ? "busy" : "broke"][vendor];
      res.writeHead(status, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify(data));
    });
  });
  await new Promise((resolve) => server.listen(PORT, "localhost", resolve));
  const providers = ["llm-anthropic", "llm-openai", "llm-gemini"];
  try {
    await plugin(vendorSource("anthropic.js", "https://api.anthropic.com", "api.anthropic.com"));
    await plugin(vendorSource("openai.js", "https://api.openai.com/v1", "api.openai.com"));
    await plugin(vendorSource("gemini.js", "https://generativelanguage.googleapis.com", "generativelanguage.googleapis.com"));
    await plugin(`export const manifest = { id: 'spender', name: 'Spender', permissions: ['llm', 'secret:anthropic', 'secret:openai', 'secret:gemini'] };
export default async (ctx) => {
  for (const name of ['anthropic', 'openai', 'gemini']) await ctx.call('secrets', 'forget', name);
  const ask = (provider, content) => ctx.call('llm', 'complete', { provider, messages: [{ role: 'user', content }] }).then((r) => 'answered ' + r.text, (e) => 'failed ' + e.message);
  for (const provider of ${JSON.stringify(providers)}) {
    ctx.log('spender-broke ' + provider + ' ' + await ask(provider, 'hello'));
    ctx.log('spender-busy ' + provider + ' ' + await ask(provider, 'busy'));
    ctx.log('spender-kept ' + provider + ' ' + JSON.stringify((await ctx.call('secrets', 'has', provider.slice(4))).set));
    // Leave no key behind: the next check gives these providers keys for its own server.
    await ctx.call('secrets', 'forget', provider.slice(4));
    ctx.log('spender-cleared ' + provider);
  }
};`);
    const paste = async (key) => {
      const field = await a.waitForSelector('[data-key^="secrets:"] input[type=password]', { timeout: 10000 }).catch(() => null);
      await field?.fill(key);
      await field?.press("Tab");
      await a.click('[data-key^="secrets:"] button:has-text("Save")').catch(() => {});
      await a.waitForSelector('[data-key^="secrets:"]', { state: "detached", timeout: 5000 }).catch(() => {});
    };
    for (const provider of providers) {
      await paste("a-key");
      const broke = await pluginLog("spender", `spender-broke ${provider}`).catch(() => "");
      check(`${provider}: an account with no credit says so, and what to do, in plain words`, /is out of credit, so .* didn't answer\. Add credit to it .* and ask again, or pick a different model\./.test(broke) && !/depleted|credit balance is too low|exceeded your current quota/.test(broke), broke);
      const busy = await pluginLog("spender", `spender-busy ${provider}`).catch(() => "");
      check(`${provider}: a key asked too often says to wait or pick a different model`, /as many requests from this .*key as it allows for now\. Wait a minute and ask again, or pick a different model\./.test(busy) && !/Quota exceeded|rate limit of|Rate limit reached/.test(busy), busy);
      check(`${provider}: the key is kept, since nothing was wrong with it`, (await pluginLog("spender", `spender-kept ${provider}`).catch(() => "")).endsWith("true"));
      await pluginLog("spender", `spender-cleared ${provider}`).catch(() => {});
    }
  } finally {
    for (const id of ["spender", ...providers]) await a.evaluate((id) => window.__host.command("uninstall", id), id).catch(() => {});
    server.close();
  }
}
