// Runs on the space's server only: a public route that makes a request with a key the site holds
// (a deployment secret, `site-test`), and says what happened. The checks use it to see the day's
// limits for a space and for an account's spaces (tests/server/site-keys.mjs).
export const manifest = {
  id: "site-keys",
  name: "Site keys",
  runs: "server",
  permissions: ["routes", "network:127.0.0.1:*", "secret:site-test"],
};

export default function (ctx) {
  ctx.routes.add("POST", "site-key", async ({ form }) => {
    const answer = await ctx.call("net", "fetch", { url: String(form?.url), method: "POST", headers: { authorization: { secret: "site-test", prefix: "Bearer " } }, body: "ping" }).then(
      (r) => ({ ok: true, status: r.status, text: r.text }),
      (error) => ({ ok: false, error: error.message }),
    );
    return { json: answer };
  });
}
