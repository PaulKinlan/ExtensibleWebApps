# Servers and spaces

The browser kernel is the source of truth on each device, and an app works with no server at all. A server adds an optional peer: the same kernel, running on a server, one per **space** (a group of people and the data they share). It syncs with each device, runs server plugins, and answers public routes. The design, with the questions still open, is in the [phase 2b design doc](https://claude.ai/artifact/RSBXjYMixAyeLy8msz6yFg). To use spaces and server plugins in an app, start with the guide's [Spaces, and plugins on a server](guide/spaces-and-servers.md); this page says how they are built.

All of it is built, on two hosts:

| Part | Where it is | Below |
| --- | --- | --- |
| **One kernel, everywhere.** The kernel's code is the same in a shared worker, a dedicated worker, a space's copy in a tab and a space's server ([where it runs](kernel.md#where-it-runs)). What differs is the environment an entry sets first ([`src/kernel/env.ts`](../src/kernel/env.ts)): [`browser.ts`](../src/kernel/browser.ts) in the browser, [`src/server/space.ts`](../src/server/space.ts) on Node, and [`src/server/cloudflare/kernel.ts`](../src/server/cloudflare/kernel.ts) on Cloudflare. The kernel keeps its folder through the `files` seam everywhere. | `src/kernel/` | [Seams](#seams) |
| **The front door**: who may join a space, which pages may open its socket, and when a space's public routes answer, decided once for every host | `src/server/front-door.ts` | [Seams](#seams) |
| **The Node host**: `npm run serve` | `src/server/serve.ts` | [The Node host](#the-node-host) |
| **The Cloudflare host**: a Durable Object per space, with its kernel in a Dynamic Worker of its own | `src/server/cloudflare/` | [The Cloudflare host](#the-cloudflare-host) |
| **Sign-in and spaces**: passkeys, OAuth providers as configuration (GitHub, Bluesky), spaces with members and invites | `src/server/auth/` | [Sign-in and spaces](#sign-in-and-spaces) |
| **Sync**: a tab in a space keeps a copy, and still works offline | `std/spaces/hub.ts`, `sync-device.ts` | [Sync](#sync) |
| **Server plugins**: `runs`, public routes, `schedule`, `email`, and `data:beforeWrite` on the server | `std/spaces/server-apps.ts`, `isolate-host.ts` | [Server plugins](#server-plugins) |
| **Proof apps**: a survey builder and a feed reader | `demos/survey/`, `demos/feeds/` | [Proof apps](#proof-apps) |

## Seams

Everything a space kernel needs from the machine it runs on is a **seam**: one small interface in [`src/seams/index.ts`](../src/seams/index.ts). Plugins never see a seam. They call services through the gate, and the kernel calls the seams.

The hosts share their policy too. [`src/server/front-door.ts`](../src/server/front-door.ts) takes a request's method, address, Origin, cookie and whether it asks for a WebSocket, and decides: `auth` (the accounts answer), `join` (a member's socket to the space's kernel, only from this site's own pages), `route` (a space's server plugins may answer), `asset` (the site's files, GET and HEAD only) or `refuse`, with a status. The Node host and the Cloudflare Worker each ask it and do only their own I/O, so a third host gets the same rules by calling it ([`tests/checks/front-door.mjs`](../tests/checks/front-door.mjs)).

Two seams are what the kernel runs on today:

| Seam | What it does | Browser | Node | Cloudflare | Memory (tests) |
| --- | --- | --- | --- | --- | --- |
| `files` | The kernel's folder: collections, the sync log, plugins, their files and settings, scheduled jobs, the outbox | the origin private file system ([`opfs.ts`](../src/seams/opfs.ts)) | a folder ([`node.ts`](../src/seams/node.ts)) | the facet's SQLite ([`durable.ts`](../src/seams/durable.ts)) | a Map |
| `isolates` | Where server plugins run | (tabs start workers instead) | a process each ([`node-isolates.ts`](../src/seams/node-isolates.ts)) | a Dynamic Worker each ([`remote-isolates.ts`](../src/seams/remote-isolates.ts)) | none |

Everything else is kept in that folder by the kernel itself: collections and the sync log as JSON files, jobs in `schedule/jobs.json` (with timers, and a Durable Object alarm on Cloudflare to wake the space), mail in `server/outbox/`, keys in `secrets.json`.

The seams interface also defines `records`, `schedule`, `secrets` and `email`, with memory and Node providers that pass the conformance checks below (a SQLite file with `node:sqlite`, timers with `schedule.json`, an env file, an outbox folder). The kernel doesn't use them yet: they are ready for records in SQLite, mail that is delivered, and keys the deployment provides. Cloudflare has only `files` so far.

### Records and the change log

The `records` seam orders every change the way a space's sync does ([Sync](#sync), which keeps its log in files today). `put(collection, id, value, base)` takes `base`, the version the writer last saw (0 means "it shouldn't exist yet"):

- If `base` is the current version, the write is accepted. It gets the next sequence number, which is also the record's new version.
- If it isn't, the write is refused as `{ ok: false, stale: true, current }`. The writer shows the newer record and keeps its own as a draft.
- `changes(since)` returns every accepted change after a sequence number, so a device that was offline catches up.

Sync works this way until CRDTs come for live editing.

### Checks every provider passes

[`tests/seams/run.mjs`](../tests/seams/run.mjs) runs the same checks against every provider: what is written reads back, paths (and links) can't leave the folder, stale writes are refused, the change log is complete and ordered, jobs run once, survive a restart and catch up once after one, a failing job doesn't stop the rest, and email refuses what isn't an address. Run them with `npm run test:seams`. `npm test` runs them too.

The seams live in `src/seams/`, beside the browser code rather than under `src/server/`, because the browser kernel uses them too: its folder is the `files` seam over the origin private file system. The server's own code (`src/server/`) is TypeScript that Node runs as it is (Node strips the types); the kernel it runs is built by Vite (`npm run build:server`), as the browser's is. Imports name their `.ts` files, and `tsconfig.server.json` checks the server and the seams with Node's types: `npm run typecheck` checks both halves.

## The Node host

`npm run serve` builds the site and a space's kernel, then serves both on this machine:

- The built site (`dist/`), the way Cloudflare's static assets serve it: a folder's `index.html` (an app's folder has its `app.html` there too, written by the build), and `404.html` for a path that isn't there.
- A kernel for each space a client joins, at `ws://127.0.0.1:8787/s/<space>/kernel`. Each one is the browser's kernel (`src/kernel/kernel.ts`), built for Node by Vite (`npm run build:server`, into `.build/server/space.js`) and started in a worker thread of its own. Its folder is `.spaces/<space>/`, through the Node `files` seam.

Only a space's members may join it: the upgrade must carry the session cookie of someone in the space (see Sign-in and spaces, below). A client speaks the messages a tab speaks to its kernel (`hello`, `command`, `event`, `bye`), as JSON over the WebSocket ([`src/server/websocket.ts`](../src/server/websocket.ts) is the server's side, with no dependency). For example, after `hello`, `{ "t": "command", "id": 1, "name": "user:list", "arg": { "app": "demos/contacts" } }` answers with the plugins the space keeps for that app.

Each space's kernel runs its server plugins in isolates (see [Server plugins](#server-plugins)), and a tab syncs with it when it opens an app at `/s/<space>/…` (see [Sync](#sync)).

Options: `node src/server/serve.ts --port 8787 --host 127.0.0.1 --spaces .spaces --site dist`. Behind a proxy that speaks HTTPS, add `--origin https://your.host` (or set `PUBLIC_ORIGIN`), so sign-in sees the address people use. [`tests/server/run.mjs`](../tests/server/run.mjs) checks it (`npm run test:server`, or `node tests/server/run.mjs node` for this host only), and `npm test` runs those checks too.

## The Cloudflare host

The same site and the same spaces run on Cloudflare: `wrangler.jsonc` points at a Worker, [`src/server/cloudflare/worker.ts`](../src/server/cloudflare/worker.ts), alongside the static assets.

- **Files that exist are served as static assets**, as before. Anything else gets `404.html`.
- **`/s/<space>/kernel` goes to that space's Durable Object, `Space`.** It is the space's supervisor: it holds the clients' WebSockets.
- **The kernel runs in a Dynamic Worker.** The supervisor loads the kernel, built by `npm run build:cloudflare` from [`src/server/cloudflare/kernel.ts`](../src/server/cloudflare/kernel.ts), as a [Dynamic Worker](https://developers.cloudflare.com/dynamic-workers/) under the space's own id. That gives each space an isolate of its own, as a worker thread does on Node.
- **The kernel's storage is a facet.** The supervisor runs the kernel as a [facet](https://developers.cloudflare.com/dynamic-workers/usage/durable-object-facets/), which has its own SQLite database. That database is the space's folder, through the `files` seam in [`src/seams/durable.ts`](../src/seams/durable.ts).

Two things are different from Node:

- **Messages cross by RPC.** Each client is a call to `join` with a function that sends to its socket, then `deliver` for each message and `leave` at the end. Inside the kernel, each client is still a `MessagePort`, as a tab is.
- **Timers wait while the kernel loads.** Cloudflare runs a module's top level outside any request, where timers aren't allowed, so the timers the kernel sets while loading (the trace's batches, say) start once it has loaded.

### The site's Fabric address

`/_fabric` speaks the [Fabric protocol](https://fabric.stevekrouse.com/protocol) by Steve Krouse. Without an account, anyone can read the source the site runs, copy it, send a change or ask a question. Nothing sent there runs, and it can't reach a space or an account: a change is checked against the source, kept in a Durable Object of its own, `Fabric`, and stays unlisted until the site's owner publishes it. [`fabric.ts`](../src/server/cloudflare/fabric.ts) is the protocol, and [`fabric-site.ts`](../src/server/cloudflare/fabric-site.ts) is what this site says in it. The build writes the source to `dist/_fabric-source/` ([`scripts/fabric-build.mjs`](../scripts/fabric-build.mjs)). Only this site's Worker has the address: Node and one app's Worker (`npm run deploy:app`) don't.

- **To read and answer what arrives,** the owner opens `/_fabric/admin`, and the owner's agents use the MCP tools at `/_fabric/admin/mcp`. Cloudflare Access signs both in: add a self-hosted application for the hostname with the path `_fabric/admin`, then set the secrets `ACCESS_TEAM_DOMAIN` (such as `example.cloudflareaccess.com`) and `ACCESS_AUD` (the application's Audience tag). Without them, both addresses are a 404. Then set the secret `ACCESS_OWNERS` to who the owner is, separated by commas: an email address for a person, and a service token's Client ID (it ends `.access`) for an agent, such as `you@example.com, 1a2b3c.access`. Access must admit someone and the list must name them. Without the list, or with an entry in it that is neither of those, both addresses refuse everyone and tell a person Access admitted what to set. So if the Access policy is widened later, the people it newly admits are still not the owner.
- **To be mailed when something arrives,** set `FABRIC_NOTIFY_TO` to your address in the dashboard.

### Running it here

`npx wrangler dev` runs all of this on this machine, with no account. [`tests/server/run.mjs`](../tests/server/run.mjs) runs the same checks against Node and against `wrangler dev`. The Durable Object's files seam also passes the seams' conformance checks, on Node's SQLite.

## Sign-in and spaces

People sign in with a **passkey**: a key their phone or computer makes for this site and unlocks with a face, a fingerprint or a screen lock. There is no password to remember, reuse or leak. Try it at [`/account/`](/account/) on either host. That page is an app like any other ([`account/app.html`](../account/app.html)): a plugin each for signing in, the other sites to sign in with, your email, your spaces and your agent keys. They ask the server through the `account` service ([`std/account/module.ts`](../std/account/module.ts)), which only the account app's own plugins may use, and a passkey is made in the page ([`account/page.js`](../account/page.js), which the host's `account` bridge loads when first asked), since the browser's WebAuthn API is only there.

- **One module, both hosts.** [`src/server/auth/accounts.ts`](../src/server/auth/accounts.ts) answers every route under `/auth/` with the web's `Request` and `Response`. It keeps accounts on the `files` seam: in `<spaces>/_accounts/` on Node, and in a Durable Object of its own, `Accounts`, on Cloudflare.
- **Passkeys are checked with WebCrypto alone.** [`src/server/auth/webauthn.ts`](../src/server/auth/webauthn.ts) reads what the authenticator sends (a little CBOR), and checks the challenge, the page's origin, the site, and the signature. It accepts ES256, Ed25519 and RS256 keys. It asks for no attestation, so it doesn't care who made the authenticator. No dependency is added.
- **The browser and the server speak WebAuthn's JSON.** The page passes the server's options to `PublicKeyCredential.parseCreationOptionsFromJSON`, and sends back `credential.toJSON()`.
- **A session is a cookie.** It holds a random token that is `HttpOnly` and `SameSite=Lax` (and `Secure` over HTTPS). The server keeps only the token's hash. Every `POST` must come from the site's own origin.

| Route | What it does |
| --- | --- |
| `POST /auth/register/options` | Options for a new passkey. With `{ name }`, it's for a new account; for someone signed in, it's one more passkey on their account. |
| `POST /auth/register` | Checks the new passkey, keeps its public key, and signs in. |
| `POST /auth/signin/options` | Options for signing in with any passkey this site knows. |
| `POST /auth/signin` | Checks the signature (and that the passkey's counter went up, if it keeps one), and signs in. |
| `GET /auth/me` | Who is signed in, or 401. |
| `POST /auth/signout` | Ends this session. |

### Spaces and members

A space holds people and their data (collections and plugins), and any app can open in it. A personal space is a space with one member. The accounts keep each space's members, so both hosts decide who may join a space's kernel in the same place, before the WebSocket opens.

| Route | What it does |
| --- | --- |
| `GET /auth/spaces` | The spaces you're in, with your role (`owner`, `editor` or `reader`). |
| `POST /auth/spaces` | `{ name }` makes a space, with you as its owner. A name is lowercase letters, numbers and dashes, and no one else's. |
| `GET /auth/spaces/<name>` | Its members. To anyone else, it's a space that doesn't exist. |
| `POST /auth/spaces/<name>/invite` | A one-time invite, for a week (its owner only), as an editor or, with `{ role: "reader" }`, a reader. `/account/?invite=<token>` accepts it once the person signs in or makes an account. |
| `POST /auth/spaces/<name>/role` | `{ user, role }` makes a member an `editor` or a `reader` (its owner only; there is one owner, whose role doesn't change). |
| `POST /auth/invites/accept` | `{ token }` joins the space the invite is for, and uses the invite up. |
| `POST /auth/spaces/<name>/leave` | Leaves it. Its owner can give `{ user }` to remove someone, and can't leave it. |
| `GET /auth/spaces/<name>/export` | A copy of the space's folder, as one JSON file, to move it to another host (its owner only). |
| `POST /auth/spaces/<name>/import` | Loads such a copy into the space, which must be empty, and starts its kernel on it (its owner only). |

Every change under `/auth/` runs one at a time, so a challenge or an invite is used once and a name gets one owner, on both hosts. Someone who leaves a space, or is removed, is disconnected from it at once. Leaving also revokes every agent key that member had for the space ([`agent-keys.ts`](../src/server/auth/agent-keys.ts)): the agents they connected to its MCP server are shut out, any stream one of them has open ends, a signed-in agent can't refresh its key, and joining the space again doesn't bring the keys back. The member makes new ones on `/account/`.

The kernel of a space knows which member each client is: the server adds it to the client's `hello` (a client can't say it itself), and sync records it with every change. Plugins hear it too: a change that came from another device or from the space's server has `by` (the member's id, or `plugin:<id>` for a server plugin) on `data:changed:<collection>`, and a server plugin's `data:beforeWrite:<collection>` hears which member's device sent the change. A device learns which member it is from the space's answer to its hello: `sync.state()` has it as `member`. The same answer names every member, by the name on their account, and the device keeps the names for when it's offline: `sync.members()` gives them to a plugin with the `members` permission, so it can show a `by` as a name.

### Who may change what

A member's role is `owner`, `editor` or `reader` ([`roles.ts`](../src/server/auth/roles.ts); a space made before roles has `member`, which reads as `editor`). The accounts say the role when someone joins a space's kernel, and it holds for that connection: changing a role closes the member's connections, so their devices join again with the new one. Making someone a reader also revokes their agent keys for the space, and a reader can't make one.

A reader is held to reading in two places, neither of which trusts their client:

- **Where the host takes a client's messages** ([`signed.ts`](../src/server/signed.ts), on both hosts). Only what is on its lists reaches the kernel, from anyone: hello and bye, sync messages (the role is stamped on each), and kernel commands by role. Everyone may run the commands that only read; the owner may also run `restart-module`, `reload` and `user:*`; nothing else runs for anyone. A command that isn't allowed is answered by the host as the command would be, `{ ok: false, error }`, with what to do instead ([Security, part 8](security.md#8-on-a-spaces-server-the-same-rules-and-a-few-more)).
- **Nothing that speaks for a view, from anyone.** A page tells its own kernel about a form's record or a button's event, and the kernel writes as the plugin that drew it. A space's server draws nothing, so `signed.ts` drops those messages from every member's client: otherwise an editor could write as one of the space's plugins, past a collection's rules.
- **Where the space takes a change** ([`hub.ts`](../std/spaces/hub.ts) asks [`permissions.ts`](../std/spaces/permissions.ts)). A reader's push is refused, change by change, with who to ask. For editors, each collection's `rules` from its plugin's manifest are checked ([`rules.ts`](../std/spaces/rules.ts)): `add`, `change` and `remove`, each `editors`, `owner` or (not for `add`) `author`. The space keeps who added each record of a collection with an `author` rule (`sync/authors.json`) and the rules themselves (`sync/rules.json`), so they hold from the moment it starts again. Only the manifests the server reads from the site count, and only from the plugin a collection belongs to. Rules that can't be read lock the collection to the owner and say so in the trace.

A refused change comes back as `{ ok: false, denied: true, error, record }`: the device puts the record back as the space has it, keeps no draft, and shows the person the error once. The space also tells each device its role, the rules and the authors with its answer to hello, so the device stops such a write before sending it ([`device-guard.ts`](../std/spaces/device-guard.ts)) and a plugin can ask first (`sync.may`, `sync.role`). None of this is in the kernel's core: the permissions are fetched only on a server, and the guard with the rest of a space's device code.

[`tests/server/roles.mjs`](../tests/server/roles.mjs) checks it on both hosts, and [`tests/checks/space-roles.mjs`](../tests/checks/space-roles.mjs) in two browsers with the household demo.

### Moving a space between hosts

A space's owner can move it from one host to another, say from Cloudflare to a Node machine of their own ([src/server/transfer.ts](../src/server/transfer.ts)). `/account/` has **Download a copy** and **Load a copy** for each space you own. The copy is the space's folder: its collections and change log, the plugins members shared, the apps opened in it (so its server plugins start again on the new host, at once, with no one connected), scheduled jobs and settings. It isn't the people: members, invites and passkeys are accounts, which belong to a host, so whoever loads the copy owns the new space and invites the others again. A copy only goes into an empty space, and is at most 24 MB. Records stamped with a member's id on the old host keep that id, which names nobody on the new one. The server checks move the feed reader's space from Cloudflare to Node and back (`moveChecks` in tests/server/run.mjs).

### A model key a space holds for its members

A space's owner can give the space one API key for a language model (Claude, Gemini or OpenAI), on `/account/` under **A model for a space**. Its members then need no key of their own: in an app opened in the space they add **The space's model** ([`std/llm/space.js`](../std/llm/space.js)), and what they ask goes to the space's server, which asks the vendor and sends back only the answer. Before a member's first question they are shown whose key pays, and each member may ask 200 questions a day (`DAILY` in [`std/spaces/model-key.ts`](../std/spaces/model-key.ts)); the owner sees on `/account/` what each member asked today.

Where the key is, and isn't:

- **It is typed into a card the kernel draws** and sent straight to the server (`account.space-key`), so no plugin holds it, the account page's own included.
- **The server keeps it encrypted, in two halves.** The key, encrypted with AES-GCM, is `model-key.json` in the space's folder. What unlocks it is 32 random bytes the host makes for that space and keeps with the accounts (`space-locks/<space>.json`), never in the space. Neither store alone holds a key that can be read, so a plugin that reads the space's files, a member's debugger, or a copy of the space gets nothing it can use. **Download a copy** leaves the key out altogether: on another host its owner gives it again.
- **It is unlocked only in the space's own kernel, for one request.** The host checks the member's session, then knocks at the kernel's `model` door ([`src/server/space-model.ts`](../src/server/space-model.ts)) with what unlocks the key. The kernel runs the same vendor plugin a browser would ([`std/llm/`](../std/llm/README.md)), and puts the key only into requests to the host that plugin's manifest names. A redirect is never followed, and if a vendor repeats the key in what it says, it is taken out before the answer leaves.
- **No route sends it back.** `GET /auth/spaces/<name>/model` says whether there is a key, for which model, and who gave it. A key the vendor refuses is marked, the members are told whom to ask, and it isn't tried again until the owner gives a new one.

This is a different promise from a person's own keys, which follow them encrypted with a passphrase or passkey only they hold, so the server can never read one ([What follows a person between devices](#what-follows-a-person-between-devices)). A key a server uses on members' behalf has to be readable by that server at the moment it is used; here it is readable only then, and only in memory.

A deployment that reaches vendors through a gateway of its own sets `MODEL_GATEWAYS` (a var on Cloudflare, an environment variable on Node) to JSON such as `{"api.anthropic.com":"https://gateway.example/anthropic"}`: the same path is asked at that address. Anything that isn't JSON of that shape, or isn't `https:`, stops the server from starting.

A model key is the space's own. Keys the *site* holds for its server plugins, whatever they are for, are set with `EWA_SECRET_<NAME>` or `DEPLOYMENT_SECRETS` and limited for each plugin, each space and each account's spaces a day: [Keys the site holds](guide/site-keys.md).

### What follows a person between devices

Signed out, everything a person adds to an app stays on the device they added it on. Signed in, it follows them: the plugins and agents they added (to one app or to every app), which of them are on, where they moved views, and the model they picked show on every device they sign in on, and a plugin removed on one goes from the others. In Customize the Plugins tab says so, marks what came **From your account**, and has **Sync now**.

**API keys follow only if the person asks, and the server can never read one.** Until they ask, keys stay in each device's own `secrets.json`, and a model that came from the account asks for its key once on each device. On their account page, **Your model keys** has them protect their keys with a passkey or a passphrase ([`account/model-keys.js`](../account/model-keys.js)). From then on:

- **Each key is encrypted on the device before it is sent** ([`std/follow/vault.ts`](../std/follow/vault.ts)), with a random vault key made on the device where the person turned this on (AES-GCM). The account keeps only that ciphertext, and refuses a `key:` or `vault:` item in any other shape.
- **The vault key is kept in the account too, locked** with a key derived from the passphrase (PBKDF2) or from the passkey (the WebAuthn PRF extension, where the browser and the passkey have it). The passphrase is typed into a card the kernel draws, so no plugin holds it; neither it nor what the passkey derives is ever sent to the server.
- **A new device asks once.** Signed in, the account page and Customize say the keys are waiting; the person unlocks them with the passphrase or passkey, the device keeps the vault key (in the origin's IndexedDB, so every app and space on the device has it), and the keys come and go like anything else that follows them. A second way to unlock can be added from a device that has them.
- **Nothing recovers a lost passphrase or passkey.** The person takes the keys out of their account (each device keeps the ones it has) and starts again.
- **A key removed on one unlocked device is removed on the others,** as a plugin is. A vendor refusing a key forgets it everywhere the same way.

The account's side is [`src/server/auth/follow.ts`](../src/server/auth/follow.ts), two routes under `/auth/` on both hosts, for whoever is signed in:

| Route | What it does |
| --- | --- |
| `GET /auth/follow?since=<n>` | The items changed after number `n`: `{ user, name, version, items: [{ key, v, h, value }] }`, with `{ key, v, gone: true }` for one that was removed. `&only=vault` gives one kind |
| `POST /auth/follow` `{ changes }` | Keeps each `{ key, h, value }` (or `{ key, gone: true }`), giving each change the next number: `{ version, saved }` |

An item is a key, a JSON value and the hash the device gave it. The account doesn't read the values; when two devices change the same item, the one that reaches the account last is kept.

| Key | What it is |
| --- | --- |
| `file:demos/trip/countdown.js` | A file in the person's `user/` folder: a plugin, an agent, or a file a plugin lists |
| `on:demos/trip/countdown` | That plugin is on |
| `move:demos/trip\|countdown\|days` | Where they moved one of a plugin's views |
| `llm:prefer` | The model that answers when a request names none |
| `key:gemini` | An API key, encrypted: `{ iv, ct }` |
| `vault:pass`, `vault:prf-<passkey>` | The vault key, locked with the passphrase or a passkey |

One account keeps at most 4 MB in 2000 items, and a file of at most 256 KB; a bigger file stays on its device, and Customize says which. The items are files on the accounts' files seam (`follow/<user>/`), so they live where the accounts do: `<spaces>/_accounts/` on Node, the accounts' Durable Object on Cloudflare.

The device's side is the `follow` kernel module ([`std/follow/module.ts`](../std/follow/module.ts)). It hashes what the device has, keeps the hash it last agreed with the account for each item (`sync/account.json`), sends what differs and writes what the account says is newer, through the same parts of the kernel a person's own change goes through, so open apps show it without a reload. It syncs as an app opens, when the person changes something, and once a minute while a tab is open. It starts only on a device where someone is signed in ([The layers](layers.md#kernel-modules)), so signed out nothing is fetched and the server is never asked.

In a space, what is the person's everywhere follows them (their every-app plugins, moves and model). The plugins they add to an app inside a space stay that space's own copy, shared with its members or not ([Space plugins](#space-plugins)).

### Signing in with another site

People can also sign in with an account they have elsewhere, over OAuth 2 with PKCE. A provider that speaks plain OAuth 2 is configuration, not code: a few URLs ([`src/server/auth/providers.ts`](../src/server/auth/providers.ts)). One that needs code is a **provider module** in [`src/server/auth/providers/`](../src/server/auth/providers/): [`github.ts`](../src/server/auth/providers/github.ts) fills in GitHub's URLs, and [`bluesky/`](../src/server/auth/providers/bluesky/) has sign-in steps of its own. [`providers/index.ts`](../src/server/auth/providers/index.ts) lists the modules a site's servers build in, and each host passes that list on, so the accounts never name a provider: adding one is a file and a line there, and taking one off the list leaves it out. A host turns providers on from its environment (Node's `process.env`, or a Worker's vars and secrets):

| Setting | What it holds |
| --- | --- |
| `AUTH_PROVIDERS` | JSON, such as `[{ "id": "github", "clientId": "Iv1..." }]`. A provider with no preset adds `authorize`, `token` and `user` URLs, and can add `scope` and `name`. |
| `<ID>_CLIENT_SECRET` | Each provider's client secret, such as `GITHUB_CLIENT_SECRET`. Keep it as a secret, never in the JSON. |

If `AUTH_PROVIDERS` is set up wrong (not JSON, an entry missing its client id or secret, an id this host has no module or URLs for, or one listed twice), the server doesn't start, and its error names each wrong entry. Nothing is quietly left out.

At the provider, register the callback URL `https://<your host>/auth/oauth/<id>/callback`. On Cloudflare, `AUTH_PROVIDERS` is a var and the secret is a Worker secret (`npx wrangler secret put GITHUB_CLIENT_SECRET`). The site's own list (GitHub and Bluesky) is under `vars` in [`wrangler.jsonc`](../wrangler.jsonc), so it is in Git and a deploy keeps it; a deploy leaves secrets alone. `npx wrangler dev` reads [`.env`](../.env) instead, which turns the list off on this machine (passkeys only), since it hasn't the secret. That file is in Git and holds no secrets: to try a provider locally, put its entry and its secret in `.env.local`, which Git ignores (as it does `.dev.vars`); and a Worker for one app ([`scripts/deploy-app.mjs`](../scripts/deploy-app.mjs)) leaves the list out.

A branch's preview on Cloudflare (`npx wrangler preview`) uses none of the settings above: it has only the bindings and variables under `previews` in [`wrangler.jsonc`](../wrangler.jsonc), with Durable Objects and databases of its own. A binding missing there makes the preview answer `error code: 1101` wherever the Worker reaches for it, so each one is repeated there ([`tests/checks/preview-config.mjs`](../tests/checks/preview-config.mjs)). A preview signs in with a passkey or Bluesky, not GitHub, and sends no mail. The "Preview sign-in" workflow ([`preview-sign-in.yml`](../.github/workflows/preview-sign-in.yml)) asks a branch's preview for `/auth/providers`.

| Route | What it does |
| --- | --- |
| `GET /auth/providers` | The providers that are on: `{ providers: [{ id, name, ask? }] }`. `ask` names a field to type before starting (Bluesky's handle). |
| `GET /auth/oauth/<id>/start` | Sends the browser to the provider, with a state cookie and a PKCE challenge. Only from this site's own pages (a browser's `Sec-Fetch-Site`), so a link on another site can't start a sign-in, or link an account someone else chose to the person signed in. |
| `GET /auth/oauth/<id>/callback` | Checks the state against this browser's cookie, trades the code for a token, and asks the provider who it is. Someone signed out is signed in to the account that identity belongs to, or a new one. Someone signed in links that identity to their account, unless it's already someone else's. It goes back to `/account/`, with `?error=` if something was wrong. |
| `GET /auth/oauth/<id>/<other>` | Anything else a sign-in flow publishes, such as Bluesky's `client-metadata.json`. |

The server keeps only who the person is at the provider (an id that never changes, and a name). It throws the provider's token away.

### Signing in with Bluesky

Bluesky (the AT Protocol) signs in with OAuth too, but its own way, so it's a module of its own, [`src/server/auth/providers/bluesky/`](../src/server/auth/providers/bluesky/). Turn it on with `{ "id": "bluesky" }` in `AUTH_PROVIDERS`. It needs no client id, no secret and nothing registered anywhere. `/account/` shows a field for the person's handle beside its button.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as This server
  participant D as DNS / PLC directory
  participant P as Their PDS
  participant A as Their sign-in server
  B->>S: GET /auth/oauth/bluesky/start?handle=alice.example.com
  S->>D: handle → DID → DID document
  S->>P: /.well-known/oauth-protected-resource
  S->>A: /.well-known/oauth-authorization-server
  S->>A: PAR (with a DPoP proof, asked again with its nonce)
  S-->>B: 302 to A's authorize page
  B->>A: signs in there
  A-->>B: 302 to /auth/oauth/bluesky/callback?code&state&iss
  B->>S: callback
  S->>A: token (DPoP, PKCE): sub = their DID
  S-->>B: signed in, back to /account/
```

What's different from GitHub, and how each part is checked:

- **The client id is a URL.** On HTTPS it's `https://<host>/auth/oauth/bluesky/client-metadata.json`, which this server publishes and the person's server reads. On `http://127.0.0.1` it's atproto's loopback client id, so it works in development with no setup. A sign-in started at `localhost` moves to `127.0.0.1` first, because the loopback client has to come back there.
- **It finds the person's server** from what they type ([`resolve.ts`](../src/server/auth/providers/bluesky/resolve.ts)): a handle (by DNS TXT `_atproto.<handle>`, or `https://<handle>/.well-known/atproto-did`), a DID, or a server's address such as `https://bsky.social`. A handle counts only if the DID's document names it back. Every URL it fetches came from someone's input or a document someone else wrote, so it only asks public HTTPS servers, not IP addresses or local names. It follows no redirects, and each fetch has a time limit and a size limit. On Node, the connection itself looks each name up and refuses unless every address is public ([`guarded-fetch.ts`](../src/server/auth/providers/bluesky/guarded-fetch.ts)), so a public-looking name that points at the machine's own network, or changes its answer between check and connection, gets nowhere. A Worker's fetch only reaches the public internet anyway.
- **Requests carry DPoP proofs** ([`dpop.ts`](../src/server/auth/providers/bluesky/dpop.ts)). Each sign-in gets a new ES256 key, kept with the sign-in's state for its five minutes and then thrown away. When the server asks for its nonce, the request goes again with it.
- **Who signed in is believed only if it adds up.** The callback's `iss` must be the server the sign-in went to. The token's `sub` (their DID) must be the account they typed, or, when they typed a server's address, that DID's own document must name the same sign-in server. Otherwise any server could say it's anyone.

The identity is the DID, which never changes even when the handle does. A new account is named by its handle. As with GitHub, the tokens are thrown away: this is sign-in only, not posting to Bluesky for the person.

| Setting in its `AUTH_PROVIDERS` entry | What it does |
| --- | --- |
| `name` | What the button says (`Bluesky`). |
| `plc` | The PLC directory, for `did:plc` (`https://plc.directory`). |
| `dns` | A DNS-over-HTTPS server that answers JSON, for handles (`https://cloudflare-dns.com/dns-query`, which works on both hosts). |
| `resolver` | A server that answers `com.atproto.identity.resolveHandle`, to ask instead of DNS and HTTPS. |
| `insecure` | `true` lets `http://` and local servers through. For the server checks only. |

[`tests/server/fake-atproto.mjs`](../tests/server/fake-atproto.mjs) is a small AT Protocol network (a PLC directory, a resolver, a PDS and its sign-in server, which checks PAR, DPoP, nonces, PKCE and the loopback client), and [`tests/server/bluesky.mjs`](../tests/server/bluesky.mjs) signs in through it on both hosts. It also tries a token for another account than the one typed, an account whose DID names another server, and an answer that names another server.

Another way to sign in was looked at, and waits:

- **FedCM** (the browser's own account chooser) is only in Chrome and Edge for now, and providers have to support it (Google does, GitHub doesn't). It's worth adding as a nicer front for providers that offer it, once more browsers have it.

[`tests/server/authenticator.mjs`](../tests/server/authenticator.mjs) is a passkey authenticator in software. The server checks use it on both hosts. They also try a used challenge, another page's origin, another site's passkey, a counter that went back, and a forged signature. They check who may make, open, invite to and leave a space, and sign in with a provider in [`tests/server/fake-oauth.mjs`](../tests/server/fake-oauth.mjs): a sign-in this browser didn't start is refused, and an identity can't be linked to two accounts. [`tests/checks/signin.mjs`](../tests/checks/signin.mjs) uses `/account/` in Chromium, with its virtual authenticator: it signs up, out and in, makes a space, and has a second person join it from the invite link.

## Sync

Each device keeps its own copy of a space's data, and works on it offline. The space orders every change, so all the copies agree. This is how it works until CRDTs come for live editing. The messages are in [`src/shared/sync.ts`](../src/shared/sync.ts), and the space's side is [`hub.ts`](../std/spaces/hub.ts).

1. A device says `{ t: "sync", op: "hello", since }` with the last sequence number it saw (0 the first time). The space answers with every change after it, and from then on sends each change it accepts.
2. A device sends the records it changed: `{ t: "sync", op: "push", id, changes: [{ collection, id, base, after }] }`. `base` is the record's version when the device changed it (0 for a new one), and `after` is the record, or null for a delete.
3. The space takes each change in turn. If `base` is still the record's version, the change gets the next sequence number, which becomes the record's version. The space's own plugins can stop it with `data:beforeWrite`, as a browser's can, and a collection the space knows is checked against its schema. Every device hears the change, with `by`, the member who made it.
4. A change based on an older version is refused as stale, with the record as the space has it, so the device can show the newer one and keep its own as a draft.

The space keeps the log beside its collections (`sync/log/`, a hundred changes to a file) with each record's version (`sync/head.json`), so a device that was away for a while catches up from wherever it was. [`tests/server/run.mjs`](../tests/server/run.mjs) checks all of this on both hosts, with two members' devices.

### A tab in a space

Any app opens in a space: `/s/family/demos/reading-list/` is the reading list, with the family space's data.

- **The page is the app's own.** The service worker answers an address inside a space with the same address outside it, and gives the page a `<base>` inside the space, so its links and screens stay there ([`sw/routes/spaces.js`](../sw/routes/spaces.js)). On a first visit the server's 404 page starts the service worker, as for any screen.
- **The space gets a kernel of its own.** The page names its shared worker after the space (`kernel:family`), so every tab in that space shares one kernel, apart from the person's own. Its data is kept in a folder of its own (`spaces/family/` in the browser's origin private file system), and the person's own plugins for an app are kept per space too. They stay the person's own unless they share one with the space (see [Space plugins](#space-plugins)).
- **That kernel keeps a copy and syncs it.** [`device.ts`](../std/spaces/device.ts) connects to the space's kernel (with the person's session cookie, so only members can), catches up, and sends each change made here. Changes from other devices are applied without a review, as the person who made them already reviewed them; views and `data:changed` listeners hear them as any write.
- **It works offline.** What changes while the server can't be reached waits in `sync/device.json` and is sent when it's back, trying again less often each time, up to every half minute.
- **Nothing anyone typed is lost.** When the space refuses a change as stale, the space's record replaces it, the tab says so, and this device's version is kept as a draft (`sync/device.json`). Two devices that made the same record (an app's sample data, say, with ids of its own) aren't in conflict.

The `sync` command says where a tab's copy is: `{ seq, member, connected, pending, drafts }`. Plugins ask the `sync` service (`state`, `keep`, `dismiss`, and the `sync:changed` event). The standard plugin [`std/sync.js`](../std/sync.js), which the reading list links, uses it to show whether the page is in step with the space and to list the drafts. Each draft has two buttons: Use mine sends that version to the space as a new change, and Keep theirs lets the draft go. Your spaces on [`/account/`](/account/) each have a link that opens the reading list in them. [`tests/checks/space-sync.mjs`](../tests/checks/space-sync.mjs) checks it in Chromium, with two people's devices, the server going away and coming back, and a record both changed meanwhile.

What isn't there yet: an app's other files don't sync. Space plugins go to the members' browsers in their own way (next).

### Space plugins

An app in a space has three levels of plugins:

| Level | Who adds it | Where it runs | Who has it |
| --- | --- | --- | --- |
| **Developer plugins** | The app's author, linked from `app.html` | Browsers, and the space's server for `runs: "server"` or `"both"` | Everyone who opens the app |
| **Space plugins** | A member, sharing one of theirs with the space | Browsers only | Every member, turned off until each turns it on |
| **User plugins** | A person, in Customize | Their browser only | Them, on that device |

A plugin a person adds is a user plugin, theirs alone. In a space, Customize has **Share with the space** beside each of them (the page command `user:share`), and lists the space's plugins in a section of their own ([`plugins.ts`](../std/spaces/plugins.ts)).

- **The space keeps it, and never runs it.** The device sends the plugin and the files its manifest lists over the sync socket (`{ t: "sync", op: "plugins", action: "add", app, files }`, one plugin at a time, 700 KB at most, so it fits one WebSocket message). The space checks it as `user:add` does, keeps it in its `user/<app>/` folder, and lists it with the member who shared it and a hash of its files in `user/shared.json`. Both folders belong to the platform, so a plugin can't write one. The server starts only the plugins an app's `app.html` links (next section), so a shared plugin never runs there, even one whose manifest says `runs: "server"`.
- **Every device hears of it.** The space sends `plugins:changed` to each device; each asks for the list (`action: "list"`), and fetches each plugin whose hash it hasn't got (`action: "get"`). A device asks again whenever it reconnects, so one that was away catches up.
- **It arrives off.** Each person turns a shared plugin on in Customize, after seeing what it asks for, so one member can't run code in another's browser without them choosing it. On or off stays each device's own. A change to a plugin arrives off again.
- **An agent is shared the same way.** One of the person's agents (an `.agent.md` file) goes to the space as its file, and each member's device makes the plugin from it. It asks each member's own model, with their own key: no key goes with it.
- **A plugin the person uses in every app is shared as a copy.** The space gets a copy for the app it is shared in, and the person's own stays in every app they open. Stopping sharing leaves that copy with them, as their own for that app.
- **A new version made by any member** (adding a plugin with the same id) goes to the space too, and so to everyone, off.
- **Any member can remove it,** as any member can delete a record: it goes from the space and from every device. **Stop sharing** (`user:unshare`) takes it from the space and the other devices, and leaves it on the device that stopped, as that person's own again. What a device did while offline is kept in `sync/plugins.json` and sent when it's back.

[`tests/checks/space-plugins.mjs`](../tests/checks/space-plugins.mjs) checks it in Chromium with two people's devices ([`space-own-shares.mjs`](../tests/checks/space-own-shares.mjs) does the same for an agent and an every-app plugin), and [`tests/server/run.mjs`](../tests/server/run.mjs) checks the space's side on both hosts: what it keeps and tells, what it refuses, and that it never runs one.

### Made apps in a space

An app a member makes in a space (at `/s/<space>/new/`) can be shared with it the same way, from Your apps. The space keeps a copy of its files under `made/shared/` ([`made-apps.ts`](../std/spaces/made-apps.ts)), checked against the rules every made app follows, and never runs it. Each other member sees it as from the space and runs it only once they accept its files on a review card; a new version reaches them the same way, and stopping sharing leaves their copies with them. [Making an app](guide/making-apps.md#sharing-it-with-a-space) says more, and [`tests/checks/space-made-apps.mjs`](../tests/checks/space-made-apps.mjs) checks it with two people's devices.

## Server plugins

A plugin can run on a space's server as well as, or instead of, in the browser. It says so in its manifest with `runs`: `"browser"` (the default), `"server"`, or `"both"`. It is the same kind of file, read by the same manifest parser and checked by the same gate. A server plugin keeps working with no app open anywhere: it can check every change a device sends with `data:beforeWrite:<collection>`, and what it writes reaches every device as a change made by that plugin.

- **Only an app's own plugins run there.** When a device opens an app in a space, it tells the space (`{ t: "sync", op: "app", app }`). The space reads that app's `app.html` from the site and starts each plugin it links that runs on the server ([`server-apps.ts`](../std/spaces/server-apps.ts)). These are the author's files, which the deployment chose to serve. The space never runs source a member's client sent, whether an app it says it opened or a plugin it added, and a member can't replace a server plugin with their own copy. User plugins and space plugins run only in browsers: the space keeps space plugins for its members' browsers ([Space plugins](#space-plugins)) and never runs them. The app's browser plugins don't run there, but the space registers the collections they declare, so a server plugin can read what they keep (a survey a member made, say).
- **They start again by themselves.** The space keeps the apps opened in it (`server/apps.json`) and starts their server plugins when its kernel starts.
- **Each one runs in an isolate,** the host's `Isolates` seam ([`src/seams/index.ts`](../src/seams/index.ts)). On Node, each plugin is a process of its own under Node's permission model ([`src/seams/node-isolates.ts`](../src/seams/node-isolates.ts)), so it can't read or write files, start processes or workers, or load native code. Its runtime ([`src/server/isolate.ts`](../src/server/isolate.ts)) also keeps it from importing Node's own modules, takes away `process`, and takes away `fetch` and `WebSocket` unless it asks for `network`. With `network`, it reaches the internet but not the server's own network: every connection is checked where its socket connects, against the address it actually goes to after DNS, so loopback, private, link-local and metadata addresses are refused however the connection was opened (redirects, WebSocket, or an undici Agent the plugin made itself), and Unix sockets are refused outright ([`src/server/network-guard.ts`](../src/server/network-guard.ts)). So a plugin that fetches an address someone typed, like a feed, can't be pointed at the machine it runs on. A deployment can name private hosts its plugins may reach anyway with `--allow-private` (or `ALLOW_PRIVATE_HOSTS`), comma-separated. On Cloudflare a plugin's Dynamic Worker sends every request through the Worker's `NetworkGuard` entrypoint ([`src/server/cloudflare/network-guard.ts`](../src/server/cloudflare/network-guard.ts)), which refuses the same cases with the same words: localhost, an IP address on a private, local or reserved network, and a redirect to one, each hop checked before it is asked. A name that resolves to a private address is refused there too. A Worker can't look a name up as it connects, so before each request the guard asks a DNS-over-HTTPS resolver for the name's addresses ([`names.ts`](../src/server/cloudflare/names.ts)) and refuses if any of them is inside, and a name the resolver can't look up isn't asked at all. The site's feed reader does the same. The resolver is Cloudflare's unless the `DNS_RESOLVER` variable names another. This is a check before the request, not the connection itself: the request looks the name up again, so a name that answers differently the second time is stopped by Cloudflare's own egress, which only reaches the public internet. The `ALLOW_PRIVATE_HOSTS` variable works there too (the server checks set it under `wrangler dev`), and the same checks run on both hosts. A plugin's process has none of the server's environment except `NODE_EXTRA_CA_CERTS`, so its https trusts the certificate authorities the server does. It talks to the kernel as a browser plugin's worker does, through the same runtime ([`src/sandbox/runtime.ts`](../src/sandbox/runtime.ts)).
- **On Cloudflare, each one is a Dynamic Worker of its own,** run as another facet of the space ([`src/server/cloudflare/isolate.ts`](../src/server/cloudflare/isolate.ts)), with the plugin's source beside the runtime as `plugin.js`. It is loaded with no outbound network (`globalOutbound: null`) unless it asks for `network`, nothing in its env (no bindings, no keys), and Node's compatibility turned off, so there's no `process` and no `node:` modules. The kernel reaches it through the space's supervisor, which also reads the app's files from the site's assets ([`src/server/cloudflare/worker.ts`](../src/server/cloudflare/worker.ts), [`src/seams/remote-isolates.ts`](../src/seams/remote-isolates.ts)).
- **The browser leaves out** a plugin that runs only on the server: an app can link it like any other.
- **Its routes are public.** A server plugin adds routes as any plugin does, with `ctx.routes.add(method, path, handler)` and the `routes` permission, and the space's server answers them at `/s/<space>/<path>`: a plugin at `/survey/survey.js` that adds `POST answer` answers `POST /s/<space>/survey/answer` ([`src/server/routes.ts`](../src/server/routes.ts)). Anyone may call one, signed in or not, from any site, so a form elsewhere or a webhook can reach the space with no one's browser open; the plugin isn't told who called. A request wakes the space if it isn't running, and waits for its apps' plugins to start. A form's fields or a JSON body come as `form` (up to 64 KB), and the answer is the same as in a browser: `html` (shown with no script), `json`, `text`, `status`, or a `redirect` to a page in the same space. A path no plugin answers, or a space that doesn't exist, gets the site's files as before.
- **They can run on a schedule.** With the `schedule` permission, `ctx.schedule.every(name, ms, handler)` runs a job again and again (at most once a second), and `ctx.schedule.at(name, when, handler)` once ([`std/schedule/module.ts`](../std/schedule/module.ts)). Jobs are kept in the space's folder (`schedule/jobs.json`), so they outlive a restart: one that came due while the space was stopped runs once when it starts, not once per miss. A job starts its space with no one connected: Node starts every space with jobs when the server starts, and on Cloudflare the space's Durable Object sets an alarm for the earliest one. Setting a job again with the same timing (as a plugin does each time it starts) keeps it as it is. In a browser, a job runs only while the kernel does.
- **They can send email.** With the `email` permission, `ctx.call("email", "send", { to, subject, text, html })` sends a message to up to 10 addresses ([`std/email/module.ts`](../std/email/module.ts)). Mail goes only to the space's members: each address must be one a member gave on their [account page](../account/app.html) (`POST /auth/me/email`) and then confirmed by opening the link mailed to it (`POST /auth/me/email/confirm`), compared without case, and the host reads them from the accounts for the space (`addresses()` in the kernel's environment). Any other address is refused, so a public route can't be used to mail strangers. The subject is one line and every address is checked. Each plugin sends at most 50 a day (counted in `server/email.json`), so a public route can't be used to send mail without end. Only a space's server sends mail; in a browser the call is refused. Each message is written down in the space's folder as `server/outbox/<time>-<id>.json`, which no plugin can read, and then delivered if the deployment sends mail; the file then says whether it went, and `send` answers `{ ok, id, delivered, error? }`. A deployment without mail can't mail a link to confirm an address, so no address is usable there and plugins' mail is refused. See [Sending email](#sending-email).

[`tests/fixtures/server-app/`](../tests/fixtures/server-app/) is a small app with a server plugin, and [`tests/server/run.mjs`](../tests/server/run.mjs) checks it on both hosts. It checks that the plugin starts when a device opens the app in a space, that its public routes answer anyone and wake the space, that a scheduled job runs and restarts the space by itself, that it sends email within its limits, that it stops a change, that its writes reach devices, what its sandbox refuses, that a member can't replace it, and that it starts again after a restart.

### Sending email

The host delivers what the email module writes to the outbox (`deliver` in the kernel's environment):

| Host | How | Set up with |
| --- | --- | --- |
| Cloudflare | Cloudflare Email Service, through the Worker's `send_email` binding `EMAIL` ([`worker.ts`](../src/server/cloudflare/worker.ts)) | Onboard the site's domain for Email Sending (dashboard, or `npx wrangler email sending enable <domain>`), then set `EMAIL_FROM` to an address on that domain, such as `Extensible Web Apps <spaces@extensibleweb.app>`, under `vars` in `wrangler.jsonc`, so the address is in Git with the rest of the Worker's settings (`keep_vars` there leaves variables set only in the dashboard alone; without it a deploy would drop them). `wrangler dev` only logs what it would send. |
| Node | SMTP, with a small client of its own ([`smtp.ts`](../src/server/smtp.ts)): `smtps://`, or `smtp://` with STARTTLS, and a password | `SMTP_URL` (`smtps://user:password@smtp.example.com:465`) and `EMAIL_FROM` in the environment of `npm run serve`. `smtp://` to localhost may skip TLS, for a local mail catcher. |

Without them, nothing is sent, and no address can be confirmed. Saving an address on `/account/` mails it a link (good for a day, used once, and opening it needs no sign-in: having it is the proof); only then do plugins' messages and **Send me a test message** (`POST /auth/me/email/test`) go to it. The accounts send one person at most five messages a day, links and tests together. The server checks send a member's mail through both: to a test mail server over SMTP on Node, and through wrangler dev's stand-in for Email Service on Cloudflare. `smtpChecks` also send through STARTTLS with a password, a subject that isn't ASCII, and HTML.

### Notifications with every tab closed

A server plugin's `ctx.call("notify", "show", { title, body?, tag?, to? })` is sent with Web Push to the devices of the space's members ([`push.ts`](../src/server/auth/push.ts)), and each device's service worker shows it ([`sw/push.js`](../sw/push.js)). The kernel's environment has `push(note)` for it on both hosts, which asks the accounts, since a device belongs to a person, not a space.

| Route | What it does |
| --- | --- |
| `GET /auth/push` | The server's public key, and your devices that get notifications. `?endpoint=` says whether that subscription is one of them (`here`). |
| `POST /auth/push` | `{ subscription, label? }` adds this device: the browser's push subscription, made for the server's key. At most 10 a person. |
| `POST /auth/push/remove` | `{ id }` or `{ endpoint }` takes one away. |
| `POST /auth/push/test` | Sends your own devices a test. |

- **The server makes its own key pair** (VAPID, RFC 8292) the first time it is needed and keeps it with the accounts (`push/vapid.json` in the accounts' files: the Accounts Durable Object on Cloudflare, the accounts' folder on Node). There is no secret to set and nothing in the repository. A push service takes a message for a subscription only from the holder of that key.
- **Each message is encrypted for the one device** (RFC 8291, `aes128gcm`, with WebCrypto on both hosts), so the push service carries it without being able to read it.
- **Only the browsers' own push services are sent to:** Chrome's and Edge's, Firefox's, Windows' and Safari's. A subscription names the address the server will post to, and a client chooses it, so any other address is refused when the device subscribes, with words that say so. A deployment can name more origins in `PUSH_HOSTS` (comma-separated, https; `--var` or `vars` on Cloudflare, the environment on Node). A `PUSH_HOSTS` that isn't a list of origins stops the server from starting.
- **Limits.** A plugin shows at most 6 a minute, and a person is sent at most 200 a day across every space. A device whose push service says its subscription has ended (404 or 410) is forgotten. When a browser replaces its subscription, the service worker gives the account the new one.
- **A browser is one person's at a time.** Signing out turns notifications off for that browser, and if someone else turns them on in it, the server takes it away from whoever had it (`push/endpoints/`), so one person's spaces never speak to another person at the same browser.
- **Every push is shown.** Browsers wake a site only to show a notification, so the service worker always shows one, whether or not the app is open.
- **Readers get them too.** A notification is something read. `to` narrows it to some members' ids, and ids that aren't members of the space are dropped.

[`tests/server/push.mjs`](../tests/server/push.mjs) checks it on both hosts against a push service of its own on the machine (which `PUSH_HOSTS` allows there): what arrives is decrypted with a test device's keys, as a browser would, and its signature checked against the server's key; a job set with `ctx.schedule.at` sends one with no client connected. [`tests/checks/push-closed-tabs.mjs`](../tests/checks/push-closed-tabs.mjs) does it in a browser: the account page turns notifications on, and the service worker shows a chore's reminder from the household demo with every tab of the site closed. A test browser can't reach a vendor's push service, so the check hands the service worker what the server sent the way a push service does (DevTools' `ServiceWorker.deliverPushMessage`), and says whether the browser could make a real subscription.

## Proof apps

[`demos/survey/`](../demos/survey/) is the first proof app. `surveys.js` builds surveys in the browser and shows the answers. `collect.js` runs only on the space's server: it serves each survey as a public form at `answer?survey=<id>`, keeps the answers (each comes to every member's device as a change by `plugin:collect`), and emails a daily digest to the member a survey names. [`tests/server/run.mjs`](../tests/server/run.mjs) checks it on both hosts. A survey a device makes becomes a public form, with what its author typed escaped. Anyone's answers reach the members' devices, a choice the survey doesn't offer is refused, and a closed survey takes nothing.

[`demos/feeds/`](../demos/feeds/) is the second. `feeds.js` keeps the feeds a person follows and shows their stories. `fetch.js` runs only on the space's server, with `network`: it reads each feed when it is added and every half hour, over https only (a feed at http://, or one that redirects there, is refused), and keeps the stories in `items` and what it found out about each feed in `fetched`. It parses RSS and Atom with patterns, since a server plugin has no DOMParser, and keeps only text, so nothing in a feed is shown as HTML. On Node it can't be pointed at the server's own network. [`tests/server/run.mjs`](../tests/server/run.mjs) checks it on Node, against an https server on the machine that the check allows: a feed a device adds is read straight away, its stories reach the device, and http:// is refused.

### The feed reader

Feeds also works with no space and no sign-in. Outside a space, its [`read-here.js`](../demos/feeds/read-here.js) asks the site to read each feed: `GET /feed-reader?url=https://…`, which [`feed-reader.ts`](../src/server/feed-reader.ts) answers on both hosts, sent there by the front door. Most sites don't let a page read their feed itself (no CORS), which is why the site does it. It is kept narrow so it isn't a way to fetch anything for anyone: https only, a redirect at a time, never the server's own network (on Node the address each name looks up to is checked as the connection is made, [`feed-reader-node.ts`](../src/server/feed-reader-node.ts); on Cloudflare a private address written in the URL is refused, and Cloudflare's egress reaches only the public internet), at most 2 MB in 15 seconds, only something that is an RSS or Atom feed, and only this site's pages (by `Origin` and `Sec-Fetch-Site`). It answers with the feed's text as JSON (titles, http(s) links, dates and plain summaries), never the feed's own bytes, so nothing from another site is served from this one's origin; a feed read in the last ten minutes is answered from memory. In a space, `fetch.js` reads the feeds on the space's server and `read-here.js` does nothing.

