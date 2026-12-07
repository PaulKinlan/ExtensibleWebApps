# Keys the site holds

A plugin on a space's server has no person in front of it to type a key into a card. So whoever runs the site can give it keys of its own, which the site's server plugins use through the same calls as a key a person gave ([API keys and web requests](keys-and-requests.md)): the plugin names the key, the kernel puts it in the request, and the plugin never sees it.

This page says how a site is given such a key, which plugins may use it, and what stops one corner of the site from spending it all.

## Giving the site a key

A key has a name, a value, and the hosts it may be sent to. It is set where the server's other settings are: variables on the Worker for Cloudflare, the environment for the Node server.

One key at a time:

```sh
EWA_SECRET_WEATHER=sk-…                 # the key called "weather"
EWA_SECRET_WEATHER_HOSTS=api.weather.example
EWA_SECRET_WEATHER_DAILY_CAP=200        # optional: the most one plugin in one space may use it in a day
```

Or all of them as JSON, in `DEPLOYMENT_SECRETS`:

```json
{ "weather": { "value": "sk-…", "hosts": ["api.weather.example"], "dailyCap": 200 } }
```

On Cloudflare set the value with `wrangler secret put`, not as a plain variable, so it isn't in `wrangler.jsonc`. A key with no hosts is not offered at all.

## Using one

Nothing changes in the plugin. It asks for the permission, and writes `{ secret: name }` in a header:

```js
export const manifest = {
  id: "forecast",
  name: "Forecast",
  runs: "server",
  permissions: ["routes", "network:api.weather.example", "secret:weather"],
};

export default (ctx) => {
  ctx.routes.add("GET", "today", async () => {
    const answer = await ctx.call("net", "fetch", {
      url: "https://api.weather.example/today",
      headers: { authorization: { secret: "weather", prefix: "Bearer " } },
    });
    return { json: JSON.parse(answer.text) };
  });
};
```

`secrets.has("weather")` answers `{ set: true, hosts, managed: true }`, never the value. The kernel takes the key out of the answer if the API repeats it back, as it does for a person's key.

## Who may use one

- **Only the site's own server plugins:** the ones an app's `app.html` links, read from the site's files and run on the space's server ([Spaces, and plugins on a server](spaces-and-servers.md)). A plugin a member added, or one kept in a space's folder, is never given the site's key, whatever its manifest asks for.
- **Only with `secret:<name>`** in the manifest, and only to the hosts the key was set for. A request to any other host is refused.
- **A key a person gave comes first.** If the app's data holds a key of the same name, that one is used and the site's is not touched.

## The limits

The site's key is paid for by whoever runs the site, and a public route can be called by anyone. Three limits, each for a day (UTC), keep one plugin, one space or one person from spending it:

| Limit | Counts | Usual | Setting |
| --- | --- | --- | --- |
| One plugin in one space | that plugin's requests with any of the site's keys | 500 | `dailyCap` on the key, `EWA_SECRET_<NAME>_DAILY_CAP`, or `DEPLOYMENT_SECRET_DAILY_CAP` for every key |
| One space | every plugin's requests in that space | 1000 | `DEPLOYMENT_SECRET_SPACE_DAILY_CAP` |
| One account's spaces | every request in every space that account owns | 2000 | `DEPLOYMENT_SECRET_ACCOUNT_DAILY_CAP` |

The first is counted by the space itself. The other two are counted with the accounts ([`src/server/auth/secret-use.ts`](../../src/server/auth/secret-use.ts)), where every space's use is seen: a limit a space counts for itself would grow with every space someone makes.

A request past a limit is refused before it is sent, and the plugin gets an error that says whose limit it was, when it starts again, and what to do:

> The space family has made 1000 requests with this site's keys today, which is the most one space may. It starts again at midnight UTC. Until then a plugin can ask the person for a key of their own, with secrets.request, or whoever runs this site can raise DEPLOYMENT_SECRET_SPACE_DAILY_CAP.

Show that message to the person, or a sentence of your own that says the same. The refusal is in the space's trace as `secret:limit`.

Three things fail closed. A limit set to something that isn't a whole number refuses every request and names the setting to fix, so a typing mistake never means "no limit". If the server can't reach the accounts to count a request, the request isn't sent. And if the day's count on file can't be read, the keys are off until midnight UTC rather than every space starting again from nothing.

`0` turns the site's keys off for that level.

## What it doesn't do

- **No key reaches a browser.** These keys are used on a space's server only. A page uses a key its person gave, or the model key a space holds for its members ([Servers and spaces](../server.md)).
- **No limit by cost.** The limits count requests, not what each one costs the site. Set a spending limit with the vendor too.
- **No per-key count across spaces.** The space and account limits count every key together.

The checks are in [`tests/checks/deployment-secrets.mjs`](../../tests/checks/deployment-secrets.mjs) and, for the space and account limits on both servers, [`tests/server/site-keys.mjs`](../../tests/server/site-keys.mjs).
