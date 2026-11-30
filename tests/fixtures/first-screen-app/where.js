// Says which screen the router gave it on its first call, and never asks again:
// it doesn't listen to router:changed. Opened at /apps/where/thing/42, it must
// say /thing/42 (tests/checks/first-screen.mjs). A screen belongs to a tab, so
// it is tab-scoped, like the reading list's book page.

export const manifest = {
  id: "where",
  name: "Where am I",
  version: "1.0.0",
  permissions: ["ui", "router"],
  scope: "tab",
};

export default async function (ctx) {
  const { path, query } = await ctx.call("router", "current");
  ctx.ui.render("main", "where", { type: "text", text: `first answer ${path} ${JSON.stringify(query)}` });
}
