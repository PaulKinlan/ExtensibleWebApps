# API reference

Printed by the kernel from its own registries (`npm run reference` writes this file, and CI rewrites it on main after each merge, so a pull request never changes it). Plugins can read the same thing as data with `ctx.call("kernel", "reference")`.

## The plugin's `ctx`

### ctx.call

`ctx.call(service, method, ...args) → Promise`

Needs: What the method needs (see Services).

Calls a kernel service. Rejects if the capability is missing, the method doesn't exist, or the service refuses.

### ctx.commands.add

`ctx.commands.add({ id, title, description?, keys?, group?, args? }, (args, { by }) => result) → off()`

Needs: nothing.

Adds a command the plugin answers: a palette lists it, its `keys` run it, and plugins with `commands` (an agent, through its tools) run it with `commands.run("<plugin>/<id>")`. The handler runs with this plugin's own rights; `by` says which plugin ran it, and what it returns goes back to the caller. Throwing fails the run. See the commands service.

### ctx.hooks.call

`ctx.hooks.call(key, value) → Promise<answer>`

Needs: nothing.

Runs one of the plugin's own serial, bail or waterfall hooks and waits for its listeners, each within the hook's time limit: a serial hook answers `{ block }` when a listener stops the action, a bail hook with the first answer, and a waterfall with value as the listeners changed it. Listening needs `hook:intercept:<id>:<key>`.

### ctx.hooks.emit

`ctx.hooks.emit(key, value) → Promise`

Needs: nothing.

Tells every listener of one of the plugin's own emit or parallel hooks (the manifest's `hooks`), with value. No other plugin can run it. Listeners hear it with `ctx.on("<id>:<key>", …)` and `hook:listen:<id>:<key>`.

### ctx.log

`ctx.log(text, level?)`

Needs: nothing.

Writes to the trace, as info or error.

### ctx.on

`ctx.on(hook, handler) → off()`

Needs: `hook:listen:<hook>` (emit, parallel) or `hook:intercept:<hook>` (serial, bail, waterfall).

Listens to a hook. In a `function` handler, `this` is a copy of ctx pinned to the action's trace. What it returns matters only for hooks that can change or stop an action.

### ctx.provide

`ctx.provide(name, { method: (...args, { caller }) => result }) → off()`

Needs: provide:<name>.

Answers the calls to a service the plugin provides: its manifest's `provides` describes the service and its methods, and other plugins call it with `ctx.call(name, method, ...args)`. Each handler gets the call's arguments, then `{ caller }`, the plugin that called; what it returns goes back to the caller, and throwing fails the call. A service name the kernel or another plugin already has is refused. See docs/layers.md.

### ctx.routes.add

`ctx.routes.add(method, path, (request) => response) → off()`

Needs: `routes`.

Answers requests for a path inside the plugin's own folder (only for plugins an app links), so a link or a form can reach the plugin. The platform's service worker sends a matching request to the kernel through an open tab. `request` is `{ method, path, query, form }`; the handler returns `{ redirect }` (a 303 to a page on this site), `{ html }` (a page in which no script runs), `{ json }` or `{ text }`, each with an optional `status`. Returning nothing lets another plugin answer, and then 404.

### ctx.schedule.at

`ctx.schedule.at(name, when, handler) → off()`

Needs: schedule.

Runs `handler` once, at `when` (ms since 1970). Kept across restarts on a space's server.

### ctx.schedule.cancel

`ctx.schedule.cancel(name) → Promise`

Needs: schedule.

Stops one of this plugin's jobs and forgets it.

### ctx.schedule.every

`ctx.schedule.every(name, ms, handler) → off()`

Needs: schedule.

Runs `handler` every `ms` milliseconds (at least 1000), first one interval from now. On a space's server the job wakes the space when it comes due, even after a restart, and a run missed while it was stopped happens once when it starts. Setting it again with the same interval keeps its timing. `off()` stops listening; the job stays until `cancel`.

### ctx.settings.get

`ctx.settings.get() → Promise<values>`

Needs: nothing.

The plugin's own settings: saved values over the manifest's defaults.

### ctx.settings.onChange

`ctx.settings.onChange((values) => …) → off()`

Needs: nothing.

Hears the person change the plugin's settings.

### ctx.storage.get

`ctx.storage.get(key) → Promise<value | null>`

Needs: nothing.

Reads the plugin's own data.

### ctx.storage.set

`ctx.storage.set(key, value) → Promise`

Needs: nothing.

Saves a JSON value in the plugin's own data (null removes it), up to 1 MB in all. Never reviewed.

### ctx.traced

`ctx.traced() → ctx`

Needs: nothing.

A copy of ctx whose calls keep the current trace id after an `await`.

### ctx.ui.html

`ctx.ui.html`…${value}…` → view`

Needs: nothing.

Builds an HTML view from a template, escaping every value (arrays are joined, nested html results go in as they are). Use it whenever text comes from data.

### ctx.ui.live

`ctx.ui.live(slot, key, (ctx) => view, order?) → { refresh(), stop() }`

Needs: `ui`.

Draws what the function returns, like `ui.render`, and draws it again whenever a collection it read (with `data.list` or `data.get` on the ctx it is given) or the plugin's settings change. Call `refresh()` after the plugin's own state changes. A collection that doesn't exist yet is followed too, so the view fills in when it appears.

### ctx.ui.onCanvas

`ctx.ui.onCanvas(id, (canvas, theme) => …)`

Needs: nothing.

Receives the OffscreenCanvas for a canvas view the plugin rendered, or a `<canvas id>` in its HTML view or template (by that id), with the page's theme: `{ scheme, colors, font }`, where colors holds fg, fg-2, bg, bg-2, surface, border, accent, accent-fg, danger, ok and warn, resolved. Use scope "tab" for plugins that draw. A canvas view rendered with `pointer: true` sends taps and drags on it as the event `canvas:pointer` (hear it with ui.onEvent): `{ canvas, type, x, y, id, kind }`, type down, move, up or cancel, x and y in the canvas's own pixels.

### ctx.ui.onEvent

`ctx.ui.onEvent((action, value) => …) → off()`

Needs: nothing.

Hears the person use the plugin's views: a button's or field's `action`, with a field's new value.

### ctx.ui.onTheme

`ctx.ui.onTheme((theme) => …) → off()`

Needs: nothing.

Hears the theme change (light and dark flip, a theme is turned on or off) in a tab where the plugin has a canvas, so it can draw again in the new colours.

### ctx.ui.render

`ctx.ui.render(slot, key, view, order?)`

Needs: `ui`.

Draws a view in a slot, under a key of the plugin's own: an HTML string (see HTML views), a JSON view, or null to remove it. Drawing again updates it in place. Plugins never touch the DOM.

### ctx.ui.views

`ctx.ui.views(file) → { render(slot, id, data?, { key?, order? }?), live(slot, id, (ctx) => data, { key?, order? }?) }`

Needs: `ui` (to render).

The `<template id>` elements in an .html file next to the plugin (only for plugins an app links). `render` draws one, filled with `data`: `{{path}}` holes in text and attribute values (an attribute that is one whole hole is left out when its value is false or missing, and bare when true), `<template for="x of path">` and `<template if="path">`. Values go in as text, and the result is checked like any HTML view. A `<style>` in the file styles only this plugin's views, below the page's own styles. `live` fills it with what the function returns, again whenever what it read changes (see `ui.live`).

## Services

Called with `ctx.call(service, method, ...args)`. A method not listed here doesn't exist. Reviewed methods show the person a diff with the plugin's reason first; they accept once, allow that plugin in that place from then on, or decline.

### account

The person's account on this site's server, for the account app's own plugins: who is signed in, passkeys, other sites to sign in with, their email address, spaces and agent keys.

#### account.came

`account.came()` → { path, title } | { error } | null

Needs: `account`.

The app the person came here from, to open in a space: the one named in ?app=/demos/x/, or the app page that linked here. null if neither. It fails, saying so, while the tab is still opening; ask again then.

#### account.get

`account.get(path)` → { status, site, ...answer }

Needs: `account`.

Asks the server's accounts (src/server/auth/) for something, as the person signed in on this device; `site` is the site's own address, for links to it. A 401 comes back as { status: 401 }, not an error; /auth/me answers { status: 404, unavailable: true } when the site has no server.

#### account.keys

`account.keys()` → { state, passphrase, passkey }

Needs: `account`.

Whether the person's API keys follow them between devices: `state` is off, locked (their account keeps them, and this device hasn't been given what unlocks them), on, or signed-out; `passphrase` and `passkey` say what unlocks them. The server keeps them encrypted and can't read one.

#### account.keys:protect

`account.keys:protect({ passkey: true }?)` → { state, passphrase, passkey }

Needs: `account`.

Has the person's API keys follow them, encrypted on this device with a key only that passphrase or passkey unlocks. Called again on a device that has them unlocked, it adds another way to unlock them.

#### account.keys:remove

`account.keys:remove()` → { state, passphrase, passkey }

Needs: `account`.

Takes the person's API keys out of their account. Each device keeps the keys it has, and asks for a key it hasn't.

#### account.keys:unlock

`account.keys:unlock({ passkey: true }?)` → { state, passphrase, passkey }

Needs: `account`.

Unlocks the person's API keys on this device, once: from then on they come and go with everything else that follows them. It fails, saying so, if the passphrase or passkey isn't the one.

#### account.load

`account.load(space)` → { status } | null

Needs: `account`.

Asks the person for a copy of a space (a .space.json file, from the server's Download a copy), right after they click, and loads it into `space`. null if they pick nothing.

#### account.notifications

`account.notifications(action?)` → { supported, permission?, here, devices: [{ id, label, created, here }] }

Needs: `account`.

Notifications on this device with every tab closed (Web Push): what a space's server plugins send with notify.show reaches the devices each member turned on here. `here` says whether this browser is one of the person's devices. It fails, saying what to do, where the browser can't, the person said no, or its push service isn't one the site sends to.

#### account.post

`account.post(path, body)` → { status, ...answer }

Needs: `account`.

Sends something to the server's accounts as the person, and raises account:changed when it works.

#### account.register

`account.register(name?)` → { status }

Needs: `account`.

Makes a passkey in this tab (the browser asks the person) and gives it to the server: a new account called `name`, or another passkey for the account signed in.

#### account.signin

`account.signin()` → { status, error? }

Needs: `account`.

Signs in with a passkey the browser has for this site (it asks the person which). { status: 401, error } if the server didn't know it.

#### account.space-key

`account.space-key(space, vendor, label?)` → { set, vendor, model, byName, at } or null

Needs: `account`.

Gives a space a model key for its members (src/server/space-model.ts): the person types it into a card the kernel draws, and it goes straight to the server, which keeps it encrypted. No plugin sees it. null if they closed the card.

#### account.start

`account.start(provider, fields?)` → true

Needs: `account`.

Goes to another site to sign in (or, signed in, to link that account): the tab leaves the app, and comes back to /account/.

### agents

Agents: Markdown files an app links with rel="agent", each run by the kernel as a plugin that asks a model and calls tools. Lists them, starts their commands, and is how an agent reaches its model and tools, so its limits hold and the app hears the agent:* events.

#### agents.begin

`agents.begin(trigger)` → { ok: true, run } or { ok: false, reason }

Needs: nothing.

For agents: starts a run, if the agent is within its limits. The agent loop calls it.

#### agents.complete

`agents.complete(run, request)` → llm.complete's answer with ok: true, or { ok: false, reason }

Needs: nothing.

For agents: llm.complete, counted against the agent's tokens a day.

#### agents.end

`agents.end(run, { stopReason, text, steps, verdict? })` → true

Needs: nothing.

For agents: ends a run, told to the app as agent:done.

#### agents.finishing

`agents.finishing(run)` → { ok: true } or { ok: false, reason, last }

Needs: nothing.

For agents: asks whether a run may end as completed (agent:beforeDone). With ok false the agent goes on, told the reason; with last true it ends the run as unfinished, with the reason as its text.

#### agents.list

`agents.list()` → [{ id, name, description, actsAs, hooks, checks, commands, inbox, topics, limits, used: { runs, tokens } }]

Needs: nothing.

The agents running now in the caller's app (every one, for a plugin no app links), what wakes them, their limits, and what they have used this hour (runs) and today (tokens).

#### agents.next

`agents.next()` → [{ command, input, from }]

Needs: nothing.

For agents: the commands waiting for this agent, which it runs in order.

#### agents.run

`agents.run(agent, command, input?)` → { ok: true }

Needs: `agents:run:<agent>`.

Starts one of an agent's commands, the ones its file lists under `on`. It runs after any run under way; listen to agent:done for the outcome.

#### agents.tool

`agents.tool(run, name, args)` → { ok, value?, error? }

Needs: nothing.

For agents: tools.call, as the agent, told to the app as agent:toolResult.

### audio

Sound, played by the tab that runs the plugin workers. Audio runs in an AudioWorklet, never through hooks.

#### audio.cancel

`audio.cancel({ group })` → { cancelled }

Needs: `audio`.

Takes back this plugin's sounds in `group` that haven't started yet, as a Stop button wants. One already sounding plays on to its end.

#### audio.forget

`audio.forget({ name })` → { forgotten }

Needs: `audio`.

Deletes a clip this plugin kept.

#### audio.keep

`audio.keep({ name, clip })` → { kept, seconds }

Needs: `audio`.

Keeps a clip in the person's data folder under a name of this plugin's own, for a clip too long for a collection (which holds 5 MB in all). Keeping a name again replaces it. At most 50 a plugin.

#### audio.kept

`audio.kept({ of? }?)` → [name]

Needs: `audio, or audio:kept:<of>`.

The names of the clips this plugin kept, or, with `of`, that plugin kept (audio:kept:<of>).

#### audio.load

`audio.load({ name, of? })` → { rate, pcm, channels? } or null

Needs: `audio, or audio:kept:<of>`.

A clip this plugin kept, or null if there is none by that name. With `of`, a plugin's id, one that plugin kept: that needs the permission audio:kept:<of>, so a timeline can read the clips an editor keeps.

#### audio.mix

`audio.mix({ tracks: [{ clip, at?, gain?, pan?, chain? }], rate?, channels?, tail? })` → { rate, pcm, channels? }

Needs: `audio`.

Mixes clips into one, offline: each track starts at `at` seconds, at its gain (1 by default, up to 4), panned from -1 (left) to 1 (right), through its own chain of processors. Tracks may differ in rate and channels. The mix is stereo (channels 2) unless channels is 1, at rate (the first track's if not given). At most 16 tracks.

#### audio.open

`audio.open({ rate?, maxSeconds?, channels? })` → { name, clip, seconds } or null

Needs: `audio`.

Opens the file chooser for a sound file (WAV, MP3, Ogg…), decodes it to one channel (or two, with channels: 2) at rate (22050 by default) and gives it back as a clip, at most maxSeconds long (15 by default, 300 at most, and no more than a clip holds). Only right after the person clicks; null if they close it.

#### audio.play

`audio.play({ processor, ms?, at?, options? })` → { played, state }

Needs: `audio`.

Plays a registered processor for `ms` milliseconds (300 by default), passing `options` as its processorOptions. With `at`, a time in ms since the epoch (Date.now()), it starts then on the audio clock: ask about 100 ms ahead. The processor's options get `start`, in the audio clock's seconds; output silence until currentTime reaches it to begin on the exact sample. With `group`, a name of the plugin's own, `cancel` can take it back before it starts.

#### audio.playClip

`audio.playClip({ clip, from?, to?, chain?, group?, at? })` → { played, ms, at }

Needs: `audio`.

Plays a clip, from and to in seconds (the whole clip if not given), through a chain of processors if given. With `group`, `stop` can end it. at is when it starts, in ms since the epoch, so a playhead can follow it.

#### audio.registerProcessor

`audio.registerProcessor(name, source)` → true

Needs: `audio`.

Registers an AudioWorklet processor, from its source, under a name.

#### audio.render

`audio.render({ clip?, source?: { processor, ms, options? }, rate?, chain?: [{ processor, options? }], tail? })` → { rate, pcm, channels? }

Needs: `audio`.

Renders a clip, offline, through a chain of registered processors (effects, each given the sound before it as its input), and gives back the new clip. Without a clip, `source` makes one: a processor played for ms, at rate (22050 by default). tail adds that many ms of silence at the end for an echo to ring into. Each processor's options get start: 0. At most 8 in a chain.

#### audio.save

`audio.save({ clip, name })` → { saved }

Needs: `audio`.

Saves a clip as a WAV file the person downloads, named name.wav: stereo if the clip is.

#### audio.stop

`audio.stop({ group })` → { stopped }

Needs: `audio`.

Stops every sound of this plugin's in `group`, the ones already sounding too: a clip's Stop button.

### authoring

The person's own plugins for an app, for a plugin editor, a Customize panel or an agent: reads the code of the plugins in the caller's app and files next to the caller, checks a draft's manifest, and adds, saves, turns on and off, removes and shares the person's own plugins. Every change but on and off waits for them to accept a review. The caller must be tab-scoped, or linked by an open app.

#### authoring.add

`authoring.add(url, { everywhere, integrity }?)` → { ok: true, id } or { ok: false, error }

Needs: `plugins:author`.

Adds a plugin from this site, such as one in the registry at /packages/, to the person's own for the caller's app, with the files its manifest lists, verifying its SHA-256 integrity when present and once they accept a review that shows its code and what it asks for. It is added off: turn it on with turn(). With { everywhere: true } it is added for every app the person opens on this device, and the review says so.

#### authoring.arrange

`authoring.arrange(plugin?, place?)` → true

Needs: `plugins:read`.

Starts the page's arrange mode, where the person sees every plugin's view that can move and drags or points it somewhere else; with a plugin (and place), that one is picked to move.

#### authoring.backup

`authoring.backup(options?)` → { ok: true, format, version, exportedAt, summary, files, file? } or { ok: false, error }

Needs: `plugins:author`.

Exports the person's entire local device OPFS profile (collections, plugins, plugin-data, user plugins, moves, grants and settings, strictly excluding secrets.json and sync session marks). With `{ download: true }` right after a click, downloads the backup as a JSON file.

#### authoring.check

`authoring.check(code)` → { ok: true, manifest: { id, name, description, scope }, permissions: [{ name, about }], replaces?: { id, name }, note? } or { ok: false, error }

Needs: `plugins:read`.

Reads a draft's manifest the way the kernel will, without running it, and says what each permission would let it do. When its id is one of the app's own plugins, which saving it would replace in this app, replaces names that plugin and note says to pick another id unless replacing it was asked for.

#### authoring.choose

`authoring.choose(prompt?)` → { at, put, label } or null

Needs: `plugins:author`.

Asks the person to point at a spot on the page, and says where: a selector and before, after, prepend or append, ready for a place in a new plugin's manifest. null if they cancel.

#### authoring.components

`authoring.components()` → [{ tag, attributes, about, html, everywhere }]

Needs: `plugins:read`.

The person's own reusable `ui-*` custom components for the caller's app.

#### authoring.copy

`authoring.copy(id)` → { id, name, code }

Needs: `plugins:author`.

A copy of a plugin the caller's app links, with an id and name of its own so it can run beside the original, and its templates read from where the original lives.

#### authoring.everywhere

`authoring.everywhere(id, on)` → { ok: true } or { ok: false, error }

Needs: `plugins:author`.

Keeps one of the person's own plugins for every app they open on this device (on true), once they accept a review that says what it can do in each, or brings one back to the caller's app alone (on false). A plugin of the same id that an app links, or that the person keeps for that app, runs there instead.

#### authoring.file

`authoring.file(path)` → the file's text

Needs: `plugins:author`.

A .js file in the caller's own folder or below it, such as the starting templates beside std/plugin-editor.js.

#### authoring.inspect

`authoring.inspect()` → true

Needs: `plugins:read`.

Starts the page's inspect mode, where the person points at a part to see which plugin drew it.

#### authoring.layout

`authoring.layout()` → { slots: [{ name, plugins }], parts: [{ selector, name, mark }], elements: [{ tag, attributes, about }] }

Needs: `plugins:read`.

Where plugins can go on the caller's page: the page's slots and which plugins draw in each, the parts its author named (ids, data-part, landmarks) with the mark that governs adding there (open, review or locked), and the ui-* elements a view can use.

#### authoring.lock

`authoring.lock(plugin, place)` → { ok: true }

Needs: `plugins:author`.

Locks a part of the page again, for a plugin that was let into it.

#### authoring.mine

`authoring.mine()` → [{ id, name, description, version?, integrity?, permissions, places, on, shared, everywhere, agent, updateAvailable, addedPermissions, error? }]

Needs: `plugins:author`.

The person's own plugins for the caller's app. In a space, shared says which are the space's plugins. everywhere says which ones they use in every app (kept once, and on or off in all of them). updateAvailable and addedPermissions say when a registry package has an update and what new permissions it asks for. error says why one can't run: its manifest can't be read, or it needs a service nothing here provides (and which registry package does).

#### authoring.move

`authoring.move(plugin, place, to)` → { ok: true } or { ok: false, error }

Needs: `plugins:manage`.

Moves one of a plugin's places in the caller's app to another spot on the page, for this person: to is { at, put, order? } with put before, after, prepend or append, or null to put it back where the plugin said. A place that hides, replaces, draws in every match or changes another plugin's view can't be moved. The author's locks still hold at the new spot.

#### authoring.packages

`authoring.packages()` → [{ id, name, description, version?, href, integrity?, permissions, can, added, updateAvailable, addedPermissions, linked, adds: [{ id, name, href, integrity? }] }]

Needs: `plugins:read`.

The site's plugin registry (/packages/): each package, its SHA-256 integrity, what its permissions let it do in words (can), whether the person has added it to this app, whether an update is available and what new permissions it requests, whether the app links it already (linked), and what adding it adds, in order.

#### authoring.page

`authoring.page()` → { space, places: [{ plugin, name, at, put, each, state, matches, fragile }], running: [{ id, name, user, unlocked }], samples: [{ href, title, id?, name?, description?, can?, places? }], inspect }

Needs: `plugins:read`.

The caller's page as Customize shows it: whether it is in a space, how each plugin's places went (drawn, waiting, declined, locked, no match, or slot when the page has its own slot of that name), which plugins run and which locked places each was let into, the samples the app offers (link rel=plugin-sample) with what each is and can do once on (read from its manifest), and whether it has inspect mode.

#### authoring.pick

`authoring.pick()` → { ok: true, ids } or { ok: false, error }

Needs: `plugins:author`.

Opens the file chooser, right after the person clicks, and adds the plugin they pick (with any files it lists), or the agent (.agent.md), to their own for the caller's app, once they accept a review of its code. It is added off.

#### authoring.remove

`authoring.remove(id)` → { ok: true } or { ok: false, error }

Needs: `plugins:author`.

Removes one of the person's own plugins for the caller's app, once they accept a review.

#### authoring.removeComponent

`authoring.removeComponent(tag)` → { ok: true } or { ok: false, error }

Needs: `plugins:author`.

Removes one of the person's custom `ui-*` components for the caller's app, once they accept a review.

#### authoring.restore

`authoring.restore(archive?)` → { ok: true, collections, plugins, files } or { ok: false, cancelled?, error }

Needs: `plugins:author`, and the person's review.

Restores a local device OPFS profile backup after checking every path and showing a single review card summarizing the collections and plugins in it. Without `archive` (right after a click), opens the file chooser to pick a `.json` backup.

#### authoring.save

`authoring.save(code, files?)` → { ok: true, id } or { ok: false, error }

Needs: `plugins:author`.

Saves a plugin (and any companion template/style files listed in its manifest's `files`) as one of the person's own for the caller's app, and turns it on, once they accept a review that shows its code and what it asks for. Code that opens with `---` frontmatter is saved as an agent of theirs (.agent.md).

#### authoring.saveComponent

`authoring.saveComponent(tag, html, { everywhere }?)` → { ok: true, tag } or { ok: false, error }

Needs: `plugins:author`.

Saves a reusable `ui-*` template component (`<template>` with optional `<style>`, `{{attribute}}` holes and `<slot>`, and no `<script>`) for the caller's app (or every app when `everywhere: true`), once the person accepts a review. Plugins in the app can then use `<ui-...>` in their HTML views and templates.

#### authoring.share

`authoring.share(id)` → { ok: true } or { ok: false, error }

Needs: `plugins:author`.

In a space: shares one of the person's own plugins with the other members, once they accept a review that shows its code. It reaches the others' devices turned off.

#### authoring.source

`authoring.source(id)` → { id, name, code }

Needs: `plugins:read`.

The code of a plugin the caller's app links, or of one of the person's own for it, on or off.

#### authoring.turn

`authoring.turn(id, on)` → { ok: true, also: [{ id, name }] } or { ok: false, error }

Needs: `plugins:manage`.

Turns one of the person's own plugins for the caller's app on or off. Turning one on turns on the person's plugins that provide the services it needs, and turning one off turns off theirs that need a service only it provides: also lists those. The app's own plugins are switched with plugins.setEnabled.

#### authoring.unlock

`authoring.unlock(plugin, place)` → { ok: true } or { ok: false, error }

Needs: `plugins:author`.

Lets a plugin into a part of the page the app's author locked, once the person accepts a review that says so.

#### authoring.unshare

`authoring.unshare(id)` → { ok: true } or { ok: false, error }

Needs: `plugins:author`.

In a space: stops sharing a space plugin, once the person accepts a review. It goes from the other members' devices and stays here as theirs.

#### authoring.update

`authoring.update(id)` → { ok: true, id, addedPermissions, version } or { ok: false, error }

Needs: `plugins:author`, and the person's review.

Updates an installed registry plugin to the site's current version after verifying its SHA-256 integrity and showing a review card that highlights any newly added permissions (or the code diff when permissions are unchanged).

### bus

Messages between agents, plugins and the person: inboxes with replies, topics, and questions on the board. A message is information, never permission.

#### bus.answer

`bus.answer(id, answer)` → true

Needs: `bus:board`.

Gives the person's answer to a question. Only a board should call it, with what the person chose or wrote.

#### bus.ask

`bus.ask(question, choices?)` → { answered: true, answer } or { answered: false }

Needs: `bus:ask`.

Asks the person a question on the board and waits for the answer, up to a day. With choices, the person picks one; otherwise they write an answer.

#### bus.post

`bus.post(topic, message)` → { ok: true, id }

Needs: `bus:post:<topic>`.

Posts to a topic. Agents that wake on the topic run, and readers hear bus:posted.

#### bus.questions

`bus.questions()` → [{ id, from, name, question, choices?, at }]

Needs: `bus:board`.

The questions waiting for the person from the plugins of the caller's app: its tab's app, for a tab-scoped board (from anyone, for a plugin no app links).

#### bus.read

`bus.read(topic, since?)` → [{ id, from, text, at }]

Needs: `bus:read:<topic>`.

The topic's recent posts (the last 50), oldest first, or only those after the post `since`.

#### bus.receive

`bus.receive()` → [{ id, from, text, data?, reply }]

Needs: `bus:inbox`.

Takes the messages waiting in the caller's inbox, oldest first. Answer each one that wants a reply with bus.reply.

#### bus.reply

`bus.reply(id, { stopReason?, text, value? })` → true

Needs: `bus:inbox`.

Answers a message the caller received. stopReason is completed (the default), steps (an agent ran out of steps), blocked, error, budget or cancelled.

#### bus.send

`bus.send(to, message, { reply? }?)` → { ok: true, id }, or with reply, the answer: { stopReason, text, value? }

Needs: `bus:send:<to>`.

Puts a message (text, or { text, data }) in an agent's or plugin's inbox. With reply: true it waits, up to 30 minutes, for the answer; an agent answers with what it says at the end of the run the message woke. Four may take part in a chain of messages, and a reply that would wait on itself (A waits on B, who would wait on A) is refused.

### commands

Commands: things to do in an app, added by the plugin that does them, and run from a palette, a shortcut or an agent's tool call.

#### commands.add

`commands.add({ id, title, description?, keys?, group?, args? })` → true

Needs: nothing.

Adds (or replaces) one of the caller's commands. Use `ctx.commands.add(command, handler)`, which also listens for it. `keys` are up to 3 shortcuts such as "Mod+K" (Cmd on a Mac, Ctrl elsewhere); `args` is an object schema for what the handler takes.

#### commands.list

`commands.list()` → [{ name, plugin, id, title, description?, keys?, group?, args? }]

Needs: `commands`.

The commands of the caller's app, sorted by group and title. Run one with `commands.run(name)`; `name` is `<plugin>/<id>`.

#### commands.remove

`commands.remove(id)` → true

Needs: nothing.

Removes one of the caller's commands. The `off()` that `ctx.commands.add` returns does this.

#### commands.run

`commands.run(name, args?)` → what the command's handler returns

Needs: `commands`.

Runs a command of the caller's app, with its own plugin's rights. `commands:before` can stop it first. Fails if the handler throws or takes longer than two minutes.

### data

Collections: typed records plugins share. A plugin declares its own in its manifest; reading or writing another's needs a capability, and writes to another's are reviewed.

#### data.collections

`data.collections()` → [{ name, owner, title, schema }]

Needs: nothing.

Every collection, with its schema.

#### data.delete

`data.delete(collection, id, reason?)` → { ok, id }

Needs: `data:write:<collection>`, and the person's review.

Deletes a record. Reviewed unless the plugin owns the collection.

#### data.get

`data.get(collection, id)` → record or null

Needs: `data:read:<collection>`.

One record.

#### data.list

`data.list(collection)` → [record], most recently changed first

Needs: `data:read:<collection>`.

Every record in a collection. Each record has its fields plus id, createdAt and updatedAt. A collection no plugin has made yet reads as empty.

#### data.put

`data.put(collection, { id?, ...fields }, reason?)` → { ok, id, outcome? } or { ok: false, errors }

Needs: `data:write:<collection>`, and the person's review.

Creates or replaces a record, checked against the collection's schema. Reviewed unless the plugin owns the collection.

#### data.query

`data.query(collection, { where?, search?, sort?, limit?, offset? }?)` → { records, total, hasMore }

Needs: `data:read:<collection>`.

Matching records in a collection: `where` matches fields or `{ $gt, $gte, $lt, $lte, $contains, $in }`, `search` searches string fields case-insensitively, `sort` is `field` or `-field`, with `limit` and `offset`.

### debug

The trace: everything the kernel, the pages and plugins did, and every error. For developer tools such as std/debug-console.js; hear new events with the `debug:trace` hook.

#### debug.app

`debug.app()` → { tab?, app? }

Needs: `debug:read`.

For a tab-scoped caller: its `tab`, and the ids of the plugins the app open there links, or no `app` if the tab hasn't opened one yet. The trace's `app:open` event says when to ask again.

#### debug.heard

`debug.heard()` → { [plugin id]: [hook names] }

Needs: `debug:read`.

The hooks each running plugin listens to now, by plugin: who a hook in the trace reached. For a tab-scoped caller whose tab has an app open, only that app's plugins. It reads what is running and starts nothing, where the kernel's reference describes (and so starts) the whole kernel.

#### debug.recent

`debug.recent()` → { startedAt, events: [{ seq, at, kind, name, plugin?, trace?, ms?, detail? }], tab?, app? }

Needs: `debug:read`.

The last 500 trace events, oldest first; `seq` counts up with each event, and `at` is milliseconds after `startedAt` (wall-clock ms). A tab-scoped caller also gets its `tab`, and `app`: the ids of the plugins the app open in that tab links, once it has opened one.

### device-model

The language model the browser carries itself (Chrome's built-in model): no key, and nothing leaves the device. Most plugins ask through llm instead.

#### device-model.prompt

`device-model.prompt({ system?, turns: [{ role, content }], schema? })` → { text, input, output }

Needs: `device-model`.

Asks the browser's model. input and output are the tokens the request and the answer took, as near as the browser says. While the model is still downloading, the error says how far it has got.

#### device-model.state

`device-model.state()` → { state: "available" | "downloadable" | "downloading" | "unavailable", progress }

Needs: nothing.

Whether this browser has a model of its own, which any plugin may ask (a list of plugins leaves out the ones that need a model the browser hasn't got). downloadable: it can have one, after a download of several GB that the first prompt() starts. progress is how much of a download has arrived, 0 to 1.

### email

Email: messages a plugin on a space's server sends to the space's members. Each is written down in the space's outbox, then delivered if the deployment can send mail.

#### email.send

`email.send({ to, subject, text, html? })` → { ok, id, delivered, error? }

Needs: `email`.

Sends a message to `to` (a member's address or a list of them, at most 10: only addresses the space's members gave on their accounts), with a one-line `subject`, plain `text` and, if given, `html`. Only on a space's server; at most 50 a day for each plugin. `delivered` says whether it went: false where the deployment can't send mail (it stays in the outbox) or delivery failed (`error` says why).

### files

Text files in the data folder. A path is checked first: no `..`, no hidden names, nothing in the platform's own folders.

#### files.read

`files.read(path)` → text or null

Needs: `files:<folder>`.

Reads a file. `<folder>` is the path's first folder.

#### files.write

`files.write(path, text, reason)` → { ok, path, outcome } or { ok, unchanged }

Needs: `files:<folder>`, and the person's review.

Writes a file, up to 5 MB. Fails if the person declines, nobody answers, or the file changed while the review was open.

### folder

A folder of files the person works on, such as a Hugo site: one they picked on their disk, or a private folder in the browser until they do. Paths are relative, with /, and never reach .git or .env files.

#### folder.about

`folder.about()` → { name, picked, allowed }

Needs: `folder:read`.

The folder's name, whether the person picked it (or it is the private one), and whether the browser lets it be used now.

#### folder.allow

`folder.allow()` → { name, allowed }

Needs: `folder:choose`.

Asks the browser to let the picked folder be used again, after a reload (right after a click).

#### folder.choose

`folder.choose()` → { name } or null

Needs: `folder:choose`.

Asks the person to pick a folder on their disk (right after a click in the app). null if they cancel. The files are left where they are.

#### folder.entries

`folder.entries(path?)` → [{ name, kind }] or null

Needs: `folder:read`.

What is in one folder (the top if left out): each file's and folder's name, and kind "file" or "directory", folders first. null if there is no such folder. Hidden names are left out.

#### folder.exists

`folder.exists(path)` → true or false

Needs: `folder:read`.

Whether there is a file at path, whatever is in it (an image, say).

#### folder.forget

`folder.forget()` → true

Needs: `folder:choose`.

Goes back to the private folder. The picked folder's files are left as they are.

#### folder.list

`folder.list(prefix?)` → [path]

Needs: `folder:read`.

Every file's path under prefix (all of them if left out), sorted, at most 5000. Hidden files, node_modules, public, resources and dist are left out.

#### folder.propose

`folder.propose(path, text, reason)` → { ok, path, outcome } or { ok, unchanged }

Needs: `folder:propose`, and the person's review.

Asks the person to let a file be written: they see the change as a diff, with the reason, and allow it once, always for this plugin, or not. Fails if they decline or nobody answers.

#### folder.read

`folder.read(path)` → text or null

Needs: `folder:read`.

A file's text, or null if there is no such file. At most 5 MB.

#### folder.readData

`folder.readData(path)` → dataUrl or null

Needs: `folder:read`.

A file that isn't text, such as a sound or an image, as a base64 data: URL (its type from its extension), or null if there is no such file. At most 32 MB.

#### folder.write

`folder.write(path, text)` → { ok, path }

Needs: `folder:write`.

Writes a file, making its folders. For the plugin that keeps the folder's files: it doesn't ask the person.

#### folder.writeData

`folder.writeData(path, dataUrl)` → { ok, path }

Needs: `folder:write`.

Writes a file that isn't text, such as an image the person dropped or a sound, from a data: URL; at most 32 MB. As write, it doesn't ask the person.

### follow

What the signed-in person added, following them between their devices: their plugins and agents, which are on, where they moved views and the model they picked go to their account on the site's server, and come from it. Their API keys too if they asked for that on their account page, encrypted so the server can't read one.

#### follow.now

`follow.now(app?)` → { on, name?, at?, error?, skipped, from, keys }

Needs: `plugins:manage`.

Sends what changed here and brings what changed elsewhere now, rather than within the minute, then answers as status does.

#### follow.status

`follow.status(app?)` → { on, name?, at?, error?, skipped, from, keys }

Needs: `plugins:read`.

Whether this device follows an account (`on`: someone is signed in and the account answers), whose, when they last agreed (`at`), why the last try failed (`error`, in words for the person), the files too big to follow (`skipped`), the ids of the app's plugins and agents that came from the account (`from`), and whether their API keys follow them (`keys`: off, locked until this device is given what unlocks them, or on).

### game

A game loop. The game's state is a plain object its plugins agree on; each tick runs game:update, then game:rules (systems answer { state } with their changes), then game:frame for whatever draws it. A new rule is a plugin that listens to one of them.

#### game.input

`game.input({ game?, type, … })` → { queued }

Needs: `game`.

What the person pressed: it goes to the systems on the next tick, in input, with the plugin that sent it as `from`. At most 32 wait for one tick.

#### game.pause

`game.pause({ game?, paused? })` → { paused }

Needs: `game`.

Pauses a game (paused true, the default) or carries on (false). Paused, it doesn't tick, and its time stands still.

#### game.start

`game.start({ game?, hz?, state? })` → { game, hz }

Needs: `game`.

Starts a game with a state (an object, {} if not given), ticking hz times a second (20 by default, 1 to 60). A game of that name already running starts again from this state. The game is named "main" unless given one, and stops when this plugin does.

#### game.state

`game.state({ game? })` → { game, running, paused, tick, time, hz, late, by, state } or { running: false }

Needs: `game`.

A game as it is now.

#### game.stop

`game.stop({ game? })` → { stopped }

Needs: `game`.

Ends a game, as a system's { over } would: game:ended goes out with the reason "stopped".

### history

Undo and redo for the person, across every write to the app's collections, whichever plugin made it.

#### history.redo

`history.redo()` → { ok, step } or { ok: false, step?, error }

Needs: `history`.

Makes the most recent undone write again. A new write to that record ends its redo.

#### history.state

`history.state()` → { undo: step or null, redo: step or null }

Needs: `history`.

What Undo and Redo would do now in the caller's app. A step is `{ kind, collection, title, id, label?, by, at, text }`, with kind add, edit or delete and text such as `delete “Coffee” in Expenses`.

#### history.undo

`history.undo()` → { ok, step } or { ok: false, step?, error }

Needs: `history`.

Takes back the app's most recent write: the record goes back to how it was, with no review. If the record changed since, that step is dropped and the answer says so; the next undo takes the one before.

### hooks

The hooks a plugin defines in its manifest's `hooks`, named `<plugin>:<key>`. Only the plugin that defines a hook runs it; others listen with ctx.on, as for the kernel's own hooks.

#### hooks.call

`hooks.call(key, value)` → what the listeners answer: the first answer of a serial or bail hook ({ block } stops the action), or value as the listeners left it after a waterfall

Needs: nothing.

Runs one of the plugin's own serial, bail or waterfall hooks and waits for its listeners, each within the hook's time limit. ctx.hooks.call(key, value) is the same.

#### hooks.emit

`hooks.emit(key, value)` → nothing

Needs: nothing.

Tells every listener of one of the plugin's own emit or parallel hooks, with value. ctx.hooks.emit(key, value) is the same.

### kernel

The kernel itself.

#### kernel.hooks

`kernel.hooks()` → { [name]: { mode, timeoutMs?, onFailure?, args?, description? } }

Needs: nothing.

Every hook and its contract.

#### kernel.ping

`kernel.ping()` → "pong"

Needs: nothing.

Answers at once; for checking the connection.

#### kernel.reference

`kernel.reference()` → the reference, as data

Needs: nothing.

This API reference, as the kernel describes itself.

### launch

Files opened with the app, when it is installed and its manifest has file_handlers: what each is, and a text file's text.

#### launch.take

`launch.take()` → [{ name, type, size, lastModified, text? }]

Needs: `launch`.

The files opened with the plugin's tab, once: they are gone after, and the tab moves back to the app's own address. text is there for a text file (text/*, JSON, CSV, Markdown) of at most 5 MB. An empty list when nothing is waiting.

### llm

Ask a language model, through whichever provider plugin the app has (std/llm/anthropic.js, std/llm/openai.js, std/llm/gemini.js, the browser's own with std/llm/chrome.js, or a space's with std/llm/space.js). The caller never holds a key.

#### llm.add

`llm.add(id)` → { ok, id?, error? }

Needs: `llm`.

Adds one of choices() to the person's own plugins for every app they open, once they accept a review of its code, and turns it on. It asks for its API key the first time it is asked something.

#### llm.choices

`llm.choices()` → [{ id, name, description, added, linked }]

Needs: `llm`.

The language models this site offers (its plugin registry's packages that provide:llm; the browser's built-in one only where the browser has it), for a plugin to offer the person when providers() is empty. added: the person has it here already; linked: the app links it.

#### llm.chunk

`llm.chunk(streamId, delta)` → true

Needs: `provide:llm`.

For a provider answering llm:stream: emits a text delta on llm:chunk for streamId.

#### llm.complete

`llm.complete({ messages, system?, tools?, schema?, model?, maxTokens?, provider? })` → { text, json?, toolCalls, stop, usage: { input, output }, provider, model, message }

Needs: `llm`.

Asks a model. messages are { role: "user" | "assistant", content } (where a user message's content is text or a list of text, image and audio parts), an assistant's { toolCalls: [{ id, name, args }], state }, or a tool's answer { role: "tool", id, name, content }; add each answer's message to messages to go on. tools are [{ name, description, parameters }]; schema (the platform's JSON Schema subset, as collections use) asks for an answer of that shape, in json, checked before it's returned. model is an id or a tier: best, balanced or fast (the default is the provider's setting). Without provider, the one the person picked answers (prefer), else the first ready one; when none has its key, each asks for it in turn until the person gives one.

#### llm.models

`llm.models(provider?)` → { models: [{ id, name? }], tiers: { best, balanced, fast }, provider }

Needs: `llm`.

The models a provider's vendor serves now (the first ready provider's, without one), and the model each tier stands for.

#### llm.prefer

`llm.prefer(provider?)` → { ok, provider? }

Needs: `llm`.

Sets which of providers() answers a request that names none, for every app the person opens on this device: what a model picker calls. Without one, back to the first that is ready.

#### llm.providers

`llm.providers()` → [{ id, name, model?, ready, preferred? }]

Needs: `llm`.

The providers the caller's app has; ready means it can answer right now, preferred that the person picked it (prefer).

#### llm.stream

`llm.stream({ messages, system?, tools?, schema?, model?, maxTokens?, provider?, streamId? })` → { text, json?, toolCalls, stop, usage: { input, output }, provider, model, message, streamId }

Needs: `llm`.

Streams an answer from a model. Takes the same request as complete with an optional streamId, emits { streamId, delta, done } on llm:chunk as text arrives (falling back to llm:complete when a provider doesn't implement llm:stream), and resolves to complete's answer with streamId.

### maker

Apps a person makes in the browser, kept on their device and served at /apps/<name>/: their files, saved after a review, each file's earlier versions, and checks of an app as written and as it runs.

#### maker.accept

`maker.accept(app)` → the same as save

Needs: `apps:make`, and the person's review.

In a space: saves an app a member shared as a made app here, or its newer version, once the person accepts one review that shows its files.

#### maker.check

`maker.check(app)` → { ok, ran, problems: [{ level, file, line?, message }], plugins }

Needs: `apps:read`.

Checks a made app's files as the kernel will read them, then, if it is open (its preview reloads), what went wrong as it ran. ran is false if it isn't open anywhere. ok is true when there are no errors.

#### maker.copyIn

`maker.copyIn(app)` → the same as save

Needs: `apps:make`, and the person's review.

In a space: copies one of the person's own apps (made outside it, on this device) in, as a made app in the space, once they accept one review. It can then be shared with the space's members.

#### maker.dropLink

`maker.dropLink()` → { ok }

Needs: `apps:read`.

Takes the app out of the tab's address without adding it.

#### maker.history

`maker.history(app, file)` → [{ version, at, by, note, removed? }]

Needs: `apps:read`.

The versions of one file of a made app, oldest first.

#### maker.link

`maker.link(app)` → { ok, url, length, files, via? } or { ok: false, error }

Needs: `apps:read`.

Makes a link that is the app: its files and none of its data, packed into the address, so nothing is kept on the site. Hands it to the system's share sheet, or copies it (via says which; call it right after the person clicks). Whoever opens it gets the app as their own, after a review.

#### maker.linked

`maker.linked()` → { name, title, files, here } or { error }, or null

Needs: `apps:read`.

The app the caller's tab was opened with a link to (link), before anything is added: the name it would get here, its title and its files' names. here is true when the person has this very app already. null when the address carries none.

#### maker.list

`maker.list()` → [{ name, title, url, files }]

Needs: `apps:read`.

The apps the person has made.

#### maker.nothing

`maker.nothing(why)` → { ok: true }

Needs: `apps:read`.

For an agent that makes apps: says that this turn saves nothing, because the person asked for nothing to be made or changed (a question, say) or it can't be made. Without it, or a save, the agent is sent back to finish.

#### maker.openFolder

`maker.openFolder(app?)` → { ok, app, url, saved, problems, skipped? } or { ok: false, error }

Needs: `apps:make`, and the person's review.

Reads an app's files from a folder the person picks (call it right after they click): app.html and the plugins, templates, styles and agents beside it. Saves them as the made app named app, or after the folder, once the person accepts one review. Other files are skipped.

#### maker.ownApps

`maker.ownApps()` → [{ name, title, here }]

Needs: `apps:read`.

In a space: the apps the person made outside it on this device (at /new/), to copy one in. here is true when an app of that name is in the space already. Empty outside a space.

#### maker.read

`maker.read(app, file)` → the file's text

Needs: `apps:read`.

One file of a made app, as it is now.

#### maker.remove

`maker.remove(app, file?)` → { ok } or { ok: false, error }

Needs: `apps:make`, and the person's review.

Removes one file of a made app, or with no file the whole app, once the person accepts. Its history is kept.

#### maker.restore

`maker.restore(app, file, version)` → { ok, versions } or { ok: false, error }

Needs: `apps:make`, and the person's review.

Puts an earlier version of a file back, once the person accepts. It becomes the newest version, so it can be undone the same way.

#### maker.save

`maker.save(app, files, note?)` → { ok, url, saved, versions, problems } or { ok: false, error, problems? }

Needs: `apps:make`, and the person's review.

Writes files of a made app, or makes a new one (its first save must hold app.html), once the person accepts one review that shows every change. Returns the checks of the app as saved.

#### maker.saveToFolder

`maker.saveToFolder(app)` → { ok, folder, files } or { ok: false, error }

Needs: `apps:read`.

Writes a copy of the app's files into a folder the person picks on their disk (call it right after they click), replacing files there with the same names. The copy is a plain app folder: open it again with openFolder, here or on another device, or check it in a checkout with npm run check.

#### maker.share

`maker.share(app)` → { ok, url } or { ok: false, error }

Needs: `apps:make`, and the person's review.

In a space: shares a made app with its members, once the person accepts. Each sees it in their apps and runs it once they accept its files; sharing it again sends them the new version the same way.

#### maker.shared

`maker.shared()` → { space, offline?, apps: [{ name, title, files, by, at, url, state }] }

Needs: `apps:read`.

In a space: the apps its members shared with it. state is new (not accepted here), changed (a newer version than the one accepted here), same, or clash (an app of that name here that didn't come from the space). space is false outside a space.

#### maker.takeLink

`maker.takeLink()` → the same as save, with app

Needs: `apps:make`, and the person's review.

Adds the app in the tab's link to the person's own apps, once they accept one review that shows every file, as any save. It never replaces an app they have: one of the same name gets the next free name. The link then leaves the address.

#### maker.unshare

`maker.unshare(app)` → { ok } or { ok: false, error }

Needs: `apps:make`, and the person's review.

In a space: stops sharing an app, once the person accepts. Members who accepted it keep their copy.

#### maker.version

`maker.version(app, file, version)` → the file's text at that version

Needs: `apps:read`.

One earlier version of a file.

### net

Web requests the kernel makes for a plugin, to the hosts its manifest names. A header can hold a secret the plugin never sees.

#### net.fetch

`net.fetch({ url, method?, headers?, body?, streamId? })` → { ok, status, headers, text }

Needs: `network:<host>`.

Fetches `url` (https:, or http: on localhost) and returns the answer as text, up to 4 MB, within ten minutes (emitting incremental chunks on `net:chunk` to the caller when `streamId` is set). A header given as `{ secret: name }` is filled with that secret, if the plugin has `secret:<name>` and the host is one the secret is for.

### notify

The operating system's notifications: tell the person something while they are away from the app.

#### notify.request

`notify.request()` → "granted", "denied", "default" or "unsupported"

Needs: `notify`.

Asks the person to allow notifications (call it right after a click in the app, from a button they pressed for it). The browser remembers the answer.

#### notify.show

`notify.show({ title, body?, tag?, always?, to? })` → true if it was shown

Needs: `notify`.

Shows a notification from one tab with the plugin's app open, when nobody is looking at the app (or `always`). False if the person hasn't allowed notifications, or is looking. At most 6 a minute for each plugin. From a plugin on a space's server, it is sent to the members' devices instead and arrives with every tab closed: true if it was sent to at least one device (each member turns notifications on for a device on their account page).

#### notify.state

`notify.state()` → "granted", "denied", "default" or "unsupported"

Needs: `notify`.

Whether the person allowed this site's notifications: "default" means they haven't been asked yet.

### outside

Lets agents outside the app use it: a plugin that opens the door gives them its own tools, as WebMCP tools in the page and as an MCP server on a space's server, with its own permissions and reviews.

#### outside.close

`outside.close()` → { ok }

Needs: `outside`.

Closes the door: outside agents can no longer call this plugin's tools.

#### outside.closeLive

`outside.closeLive()` → { ok }

Needs: `plugins:author`.

Closes this browser tab's live MCP link at once.

#### outside.liveStatus

`outside.liveStatus()` → { open, url?, clients: [name] }

Needs: `plugins:read`.

Whether this browser tab has an active live MCP link, its URL, and the names of connected MCP clients.

#### outside.open

`outside.open({ instructions? })` → { ok, tools: number }

Needs: `outside`.

Opens the door for outside agents: they may call this plugin's tools (tools.list), as this plugin. In a tab, its tools appear to the browser's agents through WebMCP; on a space's server, at /s/<space>/mcp/<plugin> for members' agents. `instructions` tells them what the app is for.

#### outside.openLive

`outside.openLive({ rotate? })` → { ok, open, url, clients: [name] }

Needs: `plugins:author`.

Opens a live MCP link (/mcp/live/<channel>/<token>) for the browser tab this call came from, so an external MCP client can connect directly to the live page on screen. Closing the tab or calling closeLive ends it.

#### outside.status

`outside.status()` → { open, tools: [name], via: ["webmcp" | "mcp"] }

Needs: `outside`.

Whether this plugin's door is open, which tools it offers, and how outside agents reach it here.

### page

The app's own page, as far as a plugin's places reach into it, and the slots plugins declare in their views.

#### page.matches

`page.matches(place)` → [{ text, data }]

Needs: `ui`.

What one of the plugin's places matches in the page: each element's text (up to 500 characters) and its data-* attributes, in page order. A plugin with `each: true` draws a view per match by rendering to `<place>#<index>`. When a transform's matches change (the plugin it changes drew again), the plugin hears the event "place:changed" with { place }.

#### page.slots

`page.slots(name)` → [{ data }]

Needs: `ui`.

The slots of a name that plugins declared in their views (`<slot name="cookbook.recipe.actions" data-id="7">`): each one's data-* attributes, in page order. Rendering to the name draws in every one; rendering to `<name>#<index>` draws in one. From then on, the plugin hears the event "slot:changed" with { slot } when those slots come, go or change.

### plugins

The plugins in the caller's app, and a switch for each. The caller must be tab-scoped; hear changes with the `plugins:changed` hook.

#### plugins.app

`plugins.app()` → [{ id, name, description, enabled }]

Needs: `plugins:read`.

Every plugin the caller's app links, in the order its app.html lists them. Empty until the tab has opened its app.

#### plugins.setEnabled

`plugins.setEnabled(id, enabled)` → true if it changed

Needs: `plugins:manage`.

Turns one of the app's plugins on or off. Saved, and applies in every tab, as the plugins panel's switch does.

### reflect

What is running in the kernel, for debuggers: every plugin with its manifest and requested and granted permissions, every hook with its owner and listeners, every worker and every tab. Read only. It covers every app open in this kernel, so it needs `reflect:read`. Pair it with the `debug:trace` hook to see events as they fire.

#### reflect.hooks

`reflect.hooks()` → [{ name, defined, kind, owner?, mode?, timeoutMs?, onFailure?, args?, description?, listen, listeners, inKernel }]

Needs: `reflect:read`.

Every hook, and every name a plugin listens to before it is defined. `kind` is kernel, plugin (from a manifest's `hooks`) or collection; `owner` the plugin that defines it; `listen` the capability listening needs; `listeners` the plugin instances listening; `inKernel` how many of the kernel's own modules listen.

#### reflect.plugins

`reflect.plugins()` → [{ id, name, description, version, origin, href, enabled, scope, runs, manifest, requested, granted, always, secrets, defines, heard, routes, commands, instances: [{ instance, tab, runsIn, heard }], linkedBy }]

Needs: `reflect:read`.

Every plugin installed. `requested` is its manifest's permissions; `granted` the capabilities the gate holds it to; `always` the places the person let it change without asking; `secrets` each secret it may use and whether it is set; `defines` the hooks it owns; `heard` the hooks it listens to; `linkedBy` the tabs whose app links it.

#### reflect.snapshot

`reflect.snapshot()` → { kernel, plugins, hooks, workers, tabs }

Needs: `reflect:read`.

All of it at once: what `plugins`, `hooks`, `workers` and `tabs` return, and `kernel`: { mode, startedAt }.

#### reflect.source

`reflect.source(id)` → string

Needs: `reflect:read`.

A plugin's code, as installed.

#### reflect.tabs

`reflect.tabs()` → [{ tab, app?, folder?, path?, spawner, member?, workers }]

Needs: `reflect:read`.

Every open tab: the folder its app is in (from the plugins it links), the screen it shows within the app (`path`), whether it starts the shared plugins' workers (`spawner`), the plugins its app links (none for a page that opened no app), and how many workers run in it.

#### reflect.workers

`reflect.workers()` → [{ instance, plugin, scope, runsIn, tab?, hooks }]

Needs: `reflect:read`.

Every plugin worker running: the instance, the tab that started its worker (`runsIn`), the tab it serves if it is tab-scoped, and how many hooks it listens to.

### router

The screen an app's tab shows, from its address (app/book/42), so screens can be bookmarked and shared, and back and forward work.

#### router.current

`router.current()` → { tab, path, query }

Needs: `router`.

The screen the plugin's tab shows: the reading list at `/demos/reading-list/book/42?tab=notes` is `{ path: "/book/42", query: { tab: "notes" } }`. The app's own address is `/`.

#### router.go

`router.go(path, { replace? }?)` → true

Needs: `router`.

Moves the plugin's tab to another screen without loading the page, as a link to it would. With `replace`, back skips the screen it leaves.

### schedule

Schedule: work a plugin wants done later, once or every so often. On a space's server a job wakes the space, even after a restart.

#### schedule.at

`schedule.at(name, when)` → true

Needs: nothing.

Runs the caller's job `name` once, at `when` (ms since 1970). Use `ctx.schedule.at(name, when, handler)`.

#### schedule.cancel

`schedule.cancel(name)` → true

Needs: nothing.

Stops one of the caller's jobs and forgets it.

#### schedule.every

`schedule.every(name, ms)` → true

Needs: nothing.

Runs the caller's job `name` every `ms` milliseconds (at least 1000), first one interval from now. Use `ctx.schedule.every(name, ms, handler)`, which also listens for it.

#### schedule.list

`schedule.list()` → [{ name, at, every? }]

Needs: nothing.

The caller's jobs, soonest first.

### secrets

API keys and tokens. A plugin never reads one: it asks the person for it by name, then uses it in requests it makes with net.fetch, which the kernel sends only to the hosts the secret was given for.

#### secrets.forget

`secrets.forget(name)` → true

Needs: `secret:<name>`.

Removes the secret.

#### secrets.has

`secrets.has(name)` → { set, hosts }

Needs: `secret:<name>`.

Whether the person has given this secret, and the hosts it may be sent to.

#### secrets.request

`secrets.request(name, { hosts, label? })` → { set }

Needs: `secret:<name>`.

Asks the person to paste the secret, in a card the kernel draws; resolves when they save it or say not now (or after ten minutes). `hosts` are the only hosts it will ever be sent to.

### settings

The plugin's own settings, from the form the plugins panel builds out of its manifest.

#### settings.get

`settings.get()` → { [key]: value }

Needs: nothing.

The plugin's settings: saved values over the manifest's defaults.

### share

Sharing a link or text out through the system's share sheet, and having what is shared to the app when it is installed as a share target.

#### share.send

`share.send({ title?, text?, url? })` → { ok, via: "share" | "clipboard" } or { ok: false, cancelled?, error? }

Needs: `share`.

Opens the system's share sheet with a link or some text, or copies it where there is none. Only right after the person clicks, as the browser asks.

#### share.take

`share.take()` → { title?, text?, url? } or null

Needs: `share`.

What was shared to the plugin's tab, once: it is gone after, and the tab moves back to the app's own address. null when nothing is waiting.

### storage

The plugin's own data, kept in `plugin-data/<id>.json` with the app's data. Never reviewed, since it is the plugin's own.

#### storage.get

`storage.get(key)` → the value, or null

Needs: nothing.

Reads a value.

#### storage.set

`storage.set(key, value)` → true

Needs: nothing.

Saves a JSON value; null removes it. Up to 1 MB in all.

### sync

How a page in a space stands with it, the drafts it kept when someone else changed a record first, and content-addressed blobs synced across the space.

#### sync.ask

`sync.ask(request)` → what llm.complete returns, or { models, tiers } for { models: true }

Needs: `space-model`.

Asks a language model on the key the space holds for its members: the request goes to the space's server, which asks the vendor with the key and sends back only the answer. The person is first shown whose key pays, once they allow it for good. What /std/llm/space.js uses to be a provider for llm: other plugins ask through llm. Fails outside a space, when the space has no key, or past a member's questions for the day.

#### sync.dismiss

`sync.dismiss(ref)` → { ok }

Needs: `sync`.

Lets a draft go: the record stays as the space has it.

#### sync.getBlob

`sync.getBlob(hash)` → { data, mediaType } or null

Needs: `sync`.

Reads a content-addressed blob by its SHA-256 hash from local storage or the space, returning `{ data, mediaType }` (`data` is a `Uint8Array`) or `null` if unknown. Plugins with `sync` or `files` permission may call this.

#### sync.keep

`sync.keep(ref)` → { ok } or { ok: false, error }

Needs: `sync`.

Makes a draft the record again, with no review, as a new change sent to the space. data:beforeWrite listeners can still stop it.

#### sync.live

`sync.live(topic, value, device?)` → { sent } (on a server, { sent, reached })

Needs: `live`.

Sends a live message, kept nowhere: from a page in a space, to the space's server plugins, which hear it as sync:live with the member and device it came from; from a server plugin, to every device that has said something on the topic (or only `device`), whose plugins hear it as sync:live. For moves and frames of a game played together, cursors, presence. A device may send 60 a second. Fails outside a space, or while the page can't reach it.

#### sync.may

`sync.may(collection, id?)` → { add, change, remove, why? }

Needs: `members`.

Whether the person signed in here may add to a collection, and change or remove a record of it, in this space: from their role (a reader changes nothing) and the collection's `rules` in its plugin's manifest. For showing a form or a button only to those who can use it, with `why` to say when they can't. The space's server decides again on every change. All true outside a space.

#### sync.members

`sync.members()` → { space, you?, members: [{ id, name }] }

Needs: `members`.

The space's members, each with the name on their account, and which of them this page is signed in as (`you`). A change's `by` and data:changed's `by` are a member's id: show the name from here. Outside a space, `space` is null and the list is empty.

#### sync.model

`sync.model()` → { space: null } or { space, set: false } or { space, set, model, vendor, byName, yours, asked, daily, refused? }

Needs: nothing.

Whether the space holds a model key for its members (its owner gives one on their account page): which model it is for, the name of who gave it and pays (`byName`), whether that is you (`yours`), and how many of the day's questions you have asked. Never the key, which stays on the space's server. Outside a space, `space` is null. Needs no permission.

#### sync.putBlob

`sync.putBlob(data, mediaType?)` → { hash, size, mediaType }

Needs: `sync`.

Stores a content-addressed binary or media blob under sync/blobs/<sha256> (capped at 2 MB per blob and 32 MB per space) and syncs it with the space. Plugins with `sync` or `files` permission may call this.

#### sync.reflect

`sync.reflect(method, id?)` → what the space's reflect.<method>() returns

Needs: `reflect:read`.

For debuggers: asks the space's own kernel, on its server, what its reflect service says (its server plugins, their permissions, hooks and workers, and the members' devices connected, each with its member). A snapshot also lists `shared`: the plugins members share, which the space keeps but never runs ({ app, id, by?, at }); source reads theirs too. Read only, like reflect. Fails outside a space, or while this page can't reach it.

#### sync.role

`sync.role()` → { space: null } or { space, role?, owner? }

Needs: nothing.

What the person signed in here may do in this space: `role` is "owner", "editor", or "reader" (who sees the space but can't change it), once the space has said, and `owner` the owner's name, to say whom to ask. For saying so before they try. Outside a space, `space` is null. Needs no permission.

#### sync.state

`sync.state()` → { space: null } or { space, member?, role?, owner?, connected, pending, drafts }

Needs: `sync`.

Whether this page keeps a copy of a space, who it is signed in as there (`member`, once the space has said) and what they may do (`role`: "owner", "editor", or "reader", who can see the space but not change it; `owner` is the owner's name, to say whom to ask), whether it reaches the space now, how many changes wait to be sent, and its drafts. A draft is `{ ref, collection, title, id, label?, mine, why, at }`: mine is the record as this device had made it (null for a delete).

#### sync.trace

`sync.trace(on)` → { on }

Needs: `reflect:read`.

For debuggers: streams the trace of the space's own kernel, on its server, to this device as it happens: the sync:trace hook carries each batch, starting with a few hundred events from before. Stops when no plugin that asked is running. Fails outside a space, or while this page can't reach it.

### tools

The service methods the caller may call, described as tools a language model can call, and a way to call one. The first piece of the agent plugin.

#### tools.call

`tools.call(name, args)` → what the method returns

Needs: nothing.

Calls a tool from `list` with the arguments a model gave, as an object. The arguments are checked against the tool's schema, then the method is called through the gate, needing what it needs and with the same reviews as `ctx.call`.

#### tools.list

`tools.list()` → [{ name, description, parameters, service, method, reviewed }]

Needs: nothing.

The caller's tools: each service method that describes its arguments and that the caller's manifest lets it call. Pass them to `llm.complete` as `tools`. A method that takes a collection is one tool per collection the caller may use, such as `data_put_books` with that collection's fields (one tool listing them, past five).

### transfer

Import and export for the person: a collection of the app's to a CSV or JSON file, and a file they choose into a collection.

#### transfer.collections

`transfer.collections()` → [{ name, title, count, fields }]

Needs: `transfer`.

The collections the caller's app's plugins own, which it can import into and export, with how many records each has and its fields.

#### transfer.export

`transfer.export(collection, format?)` → { ok, file, count }

Needs: `transfer`.

Saves every record in the collection to a file the person downloads, such as expenses-2026-11-08.csv: a column for the id, each field, and when it was made and changed.

#### transfer.import

`transfer.import(collection, reason?)` → { ok, file, added, replaced, skipped: [{ row, error }], ignored: [column] } or { ok: false, cancelled?, error }

Needs: `transfer`, and the person's review.

Asks the person for a CSV or JSON file and adds its rows to the collection, after one review of them all. Columns match fields by name or title; rows that don't fit the schema are skipped and listed; a row whose id is in the collection replaces that record. Only right after the person clicks, as the browser opens a file chooser only then.

## Hooks

The kernel's own hooks. A plugin defines more in its manifest's `hooks`, named `<plugin>:<key>`, which only it runs (with `ctx.hooks`), and each collection has `data:beforeWrite:<collection>` and `data:changed:<collection>` (see Collections). Those last while their plugin is installed, so they are listed under Installed now.

### `account:changed`

The person signed in or out, or changed something in their account (an email address, a space, a key). Ask again for what you show.

Mode: `emit`. Listening needs `account`.

Listeners get `{}`.

### `agent:beforeDone`

An agent is about to end a run as completed (not a check). A listener that knows the work isn't done may return { block: what is missing }: the agent is told and goes on, at most twice a run. Then last is true, and a block ends the run as unfinished, with the reason as what the person is told: say what happened and what to try.

Mode: `serial`, 1000 ms per listener, fails open. Listening needs `hook:intercept:agent:beforeDone`.

Listeners get `{ agent, run, tools, last }`.

### `agent:beforeTool`

An agent is about to call one of its tools, with these arguments. chain is the agents in the call's line: the caller, and any agents whose tool call it is checking. Return { block: reason } to stop the call; the agent hears the reason.

Mode: `serial`, 1000 ms per listener, fails open; an agent that checks it has 15 s. Listening needs `hook:intercept:agent:beforeTool`.

Listeners get `{ agent, run, tool, args, chain }`.

### `agent:budget`

An agent reached one of its limits, so a run didn't start or was stopped.

Mode: `emit`. Listening needs `hook:listen:agent:budget`.

Listeners get `{ agent, limit: "runs-per-hour" | "tokens-per-day", used, max }`.

### `agent:done`

An agent's run ended. stopReason is completed, steps (it reached its step limit), budget, error, timeout (a check that ran out of time), length (the model's answer was cut off before it finished) or unfinished (agent:beforeDone found its work not done). A check's run says its verdict: allow or block.

Mode: `emit`. Listening needs `hook:listen:agent:done`.

Listeners get `{ agent, run, stopReason, steps, tools, usage: { input, output }, verdict? }`.

### `agent:run`

Someone ran one of an agent's commands (agents.run). The named agent fetches it with agents.next, which only that agent may call.

Mode: `emit`. Listening needs `agent`.

Listeners get `{ agent }`.

### `agent:toolResult`

An agent called one of its tools; ok is false if the call failed.

Mode: `emit`. Listening needs `hook:listen:agent:toolResult`.

Listeners get `{ agent, run, tool, ok }`.

### `agent:wake`

An agent began a run. kind is hook, check (it was asked whether something may happen), command, message or topic. as is "person" when it acts for the person in this run (acts-as: person).

Mode: `emit`. Listening needs `hook:listen:agent:wake`.

Listeners get `{ agent, run, trigger: { kind, name }, as? }`.

### `bench:ping`

Used by the round-trip benchmark; answer with anything.

Mode: `serial`, 1000 ms per listener, fails open. Listening needs `hook:intercept:bench:ping`.

Listeners get `n`.

### `bus:answered`

A question was answered, or gave up waiting (answered is false).

Mode: `emit`. Listening needs `hook:listen:bus:answered`.

Listeners get `{ id, from, answered }`.

### `bus:asked`

An agent or plugin asked the person a question (bus.ask). The board lists it with bus.questions.

Mode: `emit`. Listening needs `hook:listen:bus:asked`.

Listeners get `{ id, from }`.

### `bus:message`

A message is waiting in to's inbox. Only plugins with an inbox hear it; the one named fetches it with bus.receive.

Mode: `emit`. Listening needs `bus:inbox`.

Listeners get `{ to }`.

### `bus:posted`

Someone posted to a topic. Read it with bus.read, which needs bus:read:<topic>.

Mode: `emit`. Listening needs `hook:listen:bus:posted`.

Listeners get `{ topic, id, from }`.

### `commands:before`

Before a command runs; `by` is the plugin that ran it (the palette, an agent), and as is "person" when that is an agent acting for the person. Return { block: reason } to stop it.

Mode: `serial`, 15000 ms per listener, fails open. Listening needs `hook:intercept:commands:before`.

Listeners get `{ name, plugin, id, args, by, as? }`.

### `commands:changed`

A command was added or removed, or the plugin that added it stopped. Call commands.list() again.

Mode: `emit`. Listening needs `commands`.

Listeners get `{}`.

### `commands:ran`

A command ran, or failed (ok false, with the error). Its arguments aren't included: listen to commands:before for those.

Mode: `emit`. Listening needs `commands`.

Listeners get `{ name, plugin, id, by, as?, ok, error? }`.

### `debug:trace`

New trace events, in batches at most ten times a second. They name every plugin and what it did, so listening needs debug:read.

Mode: `emit`. Listening needs `debug:read`.

Listeners get `[{ seq, at, kind, name, plugin?, trace?, ms?, detail? }]`.

### `game:ended`

A game ended: a system answered { over }, its plugin called game.stop, or the plugin that started it stopped.

Mode: `emit`. Listening needs `hook:listen:game:ended`.

Listeners get `{ game, tick, reason, state }`.

### `game:frame`

Each tick, last: the state to draw. at is when the tick ran (Date.now()); a plugin that draws on a canvas goes between the last two frames for smooth movement.

Mode: `emit`. Listening needs `hook:listen:game:frame`.

Listeners get `{ game, tick, hz, at, state }`.

### `game:rules`

Each tick, after game:update: systems that judge what happened (catches, collisions, scores). Answer { state } with your changes, and { over: reason } to end the game.

Mode: `waterfall`, 250 ms per listener, fails open. Listening needs `hook:intercept:game:rules`.

Listeners get `{ game, tick, dt, time, input: [{ type, … }], state }`.

### `game:started`

A game started (game.start), or started again.

Mode: `emit`. Listening needs `hook:listen:game:started`.

Listeners get `{ game, hz, state }`.

### `game:update`

Each tick of a game (std/game), first: systems move things on. dt is the tick's length in seconds; input is what the person pressed since the last tick. Answer { state } with your changes; the next system sees them.

Mode: `waterfall`, 250 ms per listener, fails open. Listening needs `hook:intercept:game:update`.

Listeners get `{ game, tick, dt, time, input: [{ type, … }], state }`.

### `history:changed`

Something was written, undone or redone, so what Undo and Redo would do may have changed: read history.state().

Mode: `emit`. Listening needs `history`.

Listeners get `{}`.

### `launch:received`

Files were opened with an app (it is installed, and its manifest has file_handlers). Call launch.take() to have them, if they were opened with your app. It carries nothing itself, as every plugin with `launch` hears it.

Mode: `emit`. Listening needs `launch`.

Listeners get `{}`.

### `llm:chunk`

A piece of a streaming answer from llm.stream, with streamId matching the request's, delta text, and done: true once the stream ends. Listening needs llm.

Mode: `emit`. Listening needs `llm`.

Listeners get `{ streamId, delta, done }`.

### `llm:complete`

Asks the provider named in request.provider for an answer. Others return nothing. Answer { text, json?, toolCalls?, stop?, usage?, model? }, or { error }, with declined: true when the person gave it no key. Listening needs provide:llm.

Mode: `bail`, 660000 ms per listener, fails open. Listening needs `provide:llm`.

Listeners get `request, with provider set to the id of the provider that should answer`.

### `llm:models`

Asks the provider named in provider which models its vendor serves. Answer { models: [{ id, name? }], tiers: { best, balanced, fast } }, or { error }. Listening needs provide:llm.

Mode: `bail`, 30000 ms per listener, fails open. Listening needs `provide:llm`.

Listeners get `{ provider }`.

### `llm:providers`

Asks which language models are available. A provider returns { providers: [...providers, itself] }. Listening needs provide:llm.

Mode: `waterfall`, 2000 ms per listener, fails open. Listening needs `provide:llm`.

Listeners get `{ providers: [{ id, name, model?, ready }] }`.

### `llm:stream`

Asks the provider named in request.provider to stream an answer, sending text deltas through llm.chunk(streamId, delta). Others return nothing; returning nothing falls back to llm:complete. Answer { text, json?, toolCalls?, stop?, usage?, model?, state? }, or { error }, with declined: true when the person gave it no key. Listening needs provide:llm.

Mode: `bail`, 660000 ms per listener, fails open. Listening needs `provide:llm`.

Listeners get `request, with provider set to the id of the provider that should answer, and streamId`.

### `maker:changed`

A made app's files were saved, restored or removed (maker.save, maker.restore, maker.remove).

Mode: `emit`. Listening needs `apps:read`.

Listeners get `{ app, files, removed? }`.

### `maker:check`

maker.check wants the app opened again, to see it run: a preview of it (std/maker/your-apps.js) reloads.

Mode: `emit`. Listening needs `apps:read`.

Listeners get `{ app }`.

### `maker:shared`

In a space: the apps its members shared changed (maker.shared lists them), or this device came back online.

Mode: `emit`. Listening needs `apps:read`.

Listeners get `{}`.

### `members:changed`

The space told this page who its members are and which one this page is signed in as, or that changed. Read sync.members().

Mode: `emit`. Listening needs `members`.

Listeners get `{}`.

### `net:chunk`

Incremental text chunks of a streaming net.fetch call, delivered only to the caller.

Mode: `emit`. Listening needs `hook:listen:net:chunk`.

Listeners get `{ streamId, chunk, done }`.

### `outside:called`

An outside agent called one of a plugin's tools, through WebMCP in a tab or MCP on a space's server. It carries the tool's name, not its arguments or answer.

Mode: `emit`. Listening needs `outside`.

Listeners get `{ plugin, tool, via: "webmcp" | "mcp", member?, ok }`.

### `plugins:beforeAdd`

Before one of the person's own plugins is added or changed (how: save, add or pick), and before they see its review card: a checker gets its code and the permissions it asks for, and may return { block: reason } to stop it. by is the plugin that asked. It carries the code, so listening needs hook:intercept:plugins:beforeAdd.

Mode: `serial`, 2000 ms per listener, fails open; an agent that checks it has 20 s. Listening needs `hook:intercept:plugins:beforeAdd`.

Listeners get `{ app, id, name, permissions, code, how, by }`.

### `plugins:changed`

A plugin was installed, removed, or turned on or off (`change` is install, uninstall, enable or disable, and `id` is the plugin), or a tab opened its app (`change` is open, and `id` is the tab), so plugins.app() may answer differently.

Mode: `emit`. Listening needs `plugins:read`.

Listeners get `{ change, id }`.

### `router:changed`

A tab moved to another screen of its app: a link to one, back or forward, or router.go. Read router.current() for the screen your instance shows.

Mode: `emit`. Listening needs `router`.

Listeners get `{ app, tab, path, query }`.

### `share:received`

Something was shared to an app from elsewhere (it is installed as a share target). Call share.take() to have it, if it was shared to your app. It carries nothing itself, as every plugin with `share` hears it.

Mode: `emit`. Listening needs `share`.

Listeners get `{}`.

### `sync:blobs`

Another member or server plugin stored a content-addressed blob in this space. Read its bytes with sync.getBlob(hash).

Mode: `emit`. Listening needs `sync`.

Listeners get `{ hash, size, mediaType }`.

### `sync:changed`

This page's sync with its space changed: it connected or lost the server, sent what it had, or kept or let go of a draft. Read sync.state().

Mode: `emit`. Listening needs `sync`.

Listeners get `{}`.

### `sync:live`

A live message in a space (sync.live): on the space's server, from a member's device, with the member and the device it came from (gone: true when that device left); on a device, from the space's server plugins (from: "space"). Nothing is kept, and it isn't traced.

Mode: `emit`. Listening needs `hook:listen:sync:live`.

Listeners get `{ topic, value, member?, device?, gone?, from? }`.

### `sync:trace`

New events in the trace of the space's own kernel, on its server, for a debugger that asked with sync.trace(true): first is the batch from before it asked (again after each reconnection), and error says the space stopped sending. They name every server plugin and what it did, so listening needs reflect:read.

Mode: `emit`. Listening needs `reflect:read`.

Listeners get `{ events: [{ seq, at, kind, name, plugin?, trace?, ms?, detail? }], first?, error? }`.

### `transfer:changed`

A record in a collection transfer.collections listed was written or deleted, so the counts may have changed: call transfer.collections() again.

Mode: `emit`. Listening needs `transfer`.

Listeners get `{}`.

### Dispatch modes

| Mode | What happens |
| --- | --- |
| `emit` | Every listener is told; nothing comes back. Listening needs hook:listen. |
| `parallel` | Every listener is told at once; nothing comes back. Listening needs hook:listen. |
| `serial` | Listeners answer one after another; returning { block } stops the action. Listening needs hook:intercept. |
| `bail` | Listeners answer one after another; the first answer wins. Listening needs hook:intercept. |
| `waterfall` | Each listener can change the value before the next sees it, or return { block }. Listening needs hook:intercept. |

## Capabilities

A plugin lists what it needs in its manifest's `permissions`; the gate checks every message against them. A trailing `*` grants everything that starts with what comes before it.

| Capability | Lets a plugin |
| --- | --- |
| `ui` | Draw views with ctx.ui.render. |
| `schedule` | Run work later, once or every so often, with ctx.schedule. On a space's server a job wakes the space. |
| `routes` | Answer requests for paths in the plugin's own folder with ctx.routes.add. |
| `network` | Run in a worker whose policy allows fetch and WebSockets to https: hosts. Without it, a plugin can't connect anywhere. |
| `ui:theme` | Set design tokens for the whole app with the manifest's `theme`. |
| `ui:transform:<plugin>` | Change that plugin's views with places whose `in` names it: add to them, replace or hide parts of them. See docs/guide/slots-and-transforms.md. |
| `hook:listen:<hook>` | Listen to an emit or parallel hook. |
| `hook:intercept:<hook>` | Listen to a hook that can change or stop an action (serial, bail, waterfall). |
| `account` | Call account.get, account.post, account.space-key, account.register, account.signin, account.start, account.load, account.keys, account.keys:protect, account.keys:unlock, account.keys:remove, account.notifications, account.came. |
| `agents:run:<agent>` | Call agents.run. |
| `apps:make` | Call maker.save, maker.remove, maker.restore, maker.openFolder, maker.share, maker.accept, maker.copyIn, maker.takeLink, maker.unshare. |
| `apps:read` | Call maker.list, maker.nothing, maker.read, maker.history, maker.version, maker.saveToFolder, maker.shared, maker.ownApps, maker.link, maker.linked, maker.dropLink, maker.check. |
| `audio` | Call audio.registerProcessor, audio.play, audio.cancel, audio.stop, audio.render, audio.mix, audio.keep, audio.forget, audio.playClip, audio.open, audio.save. |
| `audio, or audio:kept:<of>` | Call audio.load, audio.kept. |
| `bus:ask` | Call bus.ask. |
| `bus:board` | Call bus.questions, bus.answer. |
| `bus:inbox` | Call bus.receive, bus.reply. |
| `bus:post:<topic>` | Call bus.post. |
| `bus:read:<topic>` | Call bus.read. |
| `bus:send:<to>` | Call bus.send. |
| `commands` | Call commands.list, commands.run. |
| `data:read:<collection>` | Call data.list, data.query, data.get. |
| `data:write:<collection>` | Call data.put, data.delete. |
| `debug:read` | Call debug.recent, debug.app, debug.heard. |
| `device-model` | Call device-model.prompt. |
| `email` | Call email.send. |
| `files:<folder>` | Call files.read, files.write. |
| `folder:choose` | Call folder.choose, folder.allow, folder.forget. |
| `folder:propose` | Call folder.propose. |
| `folder:read` | Call folder.about, folder.list, folder.entries, folder.read, folder.readData, folder.exists. |
| `folder:write` | Call folder.write, folder.writeData. |
| `game` | Call game.start, game.stop, game.pause, game.input, game.state. |
| `history` | Call history.state, history.undo, history.redo. |
| `launch` | Call launch.take. |
| `live` | Call sync.live. |
| `llm` | Call llm.providers, llm.prefer, llm.models, llm.choices, llm.add, llm.complete, llm.stream. |
| `members` | Call sync.members, sync.may. |
| `network:<host>` | Call net.fetch. |
| `notify` | Call notify.state, notify.request, notify.show. |
| `outside` | Call outside.open, outside.close, outside.status. |
| `plugins:author` | Call authoring.copy, authoring.mine, authoring.add, authoring.update, authoring.backup, authoring.restore, authoring.pick, authoring.unlock, authoring.lock, authoring.choose, authoring.share, authoring.unshare, authoring.everywhere, authoring.save, authoring.saveComponent, authoring.removeComponent, authoring.remove, authoring.file, outside.openLive, outside.closeLive. |
| `plugins:manage` | Call authoring.turn, authoring.move, plugins.setEnabled, follow.now. |
| `plugins:read` | Call authoring.source, authoring.page, authoring.packages, authoring.arrange, authoring.layout, authoring.inspect, authoring.components, authoring.check, plugins.app, follow.status, outside.liveStatus. |
| `provide:llm` | Call llm.chunk. |
| `reflect:read` | Call reflect.snapshot, reflect.plugins, reflect.hooks, reflect.workers, reflect.tabs, reflect.source, sync.reflect, sync.trace. |
| `router` | Call router.current, router.go. |
| `secret:<name>` | Call secrets.has, secrets.request, secrets.forget. |
| `share` | Call share.send, share.take. |
| `space-model` | Call sync.ask. |
| `sync` | Call sync.state, sync.keep, sync.putBlob, sync.getBlob, sync.dismiss. |
| `transfer` | Call transfer.collections, transfer.export, transfer.import. |
| `ui` | Call page.matches, page.slots. |

## Manifest

`export const manifest = { ... }` must be the module's first statement, a plain literal, read before any of the plugin's code runs.

| Field | Meaning |
| --- | --- |
| `id` | Required. Lowercase letters, digits and dashes, starting with a letter; at most 64 characters. A plugin with the same id replaces the one installed. |
| `name` | Required. The name the person sees. |
| `version` | Optional. Shown nowhere yet. |
| `description` | Optional. Shown as the name's tooltip in the plugins panel. |
| `permissions` | Required, may be empty. Capabilities (see Capabilities). |
| `order` | Optional. Where the plugin's views go among others in the same slot; lower comes first. |
| `scope` | "shared" (the default): one worker for every tab. "tab": one worker per open tab, for plugins that draw or keep view state. |
| `runs` | "browser" (the default): in the browser, on each device. "server": only in a space's kernel on its server, for an app opened in a space (/s/<space>/…), with no app open anywhere; it has no UI, no file system, and no network unless it asks for `network`. "both": in each. See docs/server.md. |
| `collections` | Optional. Up to 10 collections the plugin owns: { name: { title?, schema } }, each schema a JSON Schema subset (see Collections). The owner reads and writes its own without asking. In a space, `rules` says which members may change it ({ add?, change?, remove? }, each "editors", "owner" or, for change and remove, "author": whoever added the record); the space's server enforces them. |
| `settings` | Optional. Up to 30 settings, each { type, title?, description?, default?, enum? }; type is string, number or boolean, and enum (a list of choices) is for strings. The plugins panel builds the form. |
| `places` | Optional. Up to 20 places in the app's page, for pages with no slot to draw in: { name: { at, put, each?, in? } }. `at` is a CSS selector run against the page (never inside another plugin's view, unless `in` names that plugin: a view transform, which needs the permission ui:transform:<in>); `put` is "before", "after", "prepend", "append", "replace" or "hide"; `each` uses every match, up to 200, instead of the first. Render to the name as to a slot. Needs the ui permission. See docs/guide/places.md. |
| `theme` | Optional. Design tokens the plugin sets for the whole app: { "--accent": "light-dark(#7c3aed, #c4b5fd)" }. Only --bg, --bg-2, --surface, --fg, --fg-2, --border, --accent, --accent-fg, --action, --action-fg, --ok, --warn, --danger, --radius-sm, --radius, --radius-lg, --shadow-1, --font, --mono, color-scheme, to plain values (nothing that loads a file). They sit above the platform's defaults and below the page's own styles. Needs the ui:theme permission. See docs/guide/styling.md. |
| `hooks` | Optional. Up to 20 hooks the plugin defines: { key: { mode, args?, description?, timeoutMs?, agentTimeoutMs?, onFailure?, quiet? } }. Each is the hook `<id>:<key>` (keys are lowercase letters, digits and dashes), which only this plugin runs, with ctx.hooks.emit or ctx.hooks.call; others listen with ctx.on and hook:listen or hook:intercept, as for the kernel's hooks, and may listen before the plugin is installed. A listener has timeoutMs to answer (1000 ms if not given, at most 5000); an agent that checks it has agentTimeoutMs (at most 30 s; without one, agents can't check it). A hook that runs many times a second (a game's moves) says `quiet: true`, and isn't traced unless a listener fails. A hook lasts while its plugin is installed. These limits are the defaults; a site may change them in kernel.json's `hooks`. |
| `services` | Optional. Up to 30 services the plugin calls that not every site runs, by name: ["llm", "bus"]. The kernel's own services (data, storage, settings and the rest) are always there and needn't be listed. A plugin that lists a service the site doesn't run isn't started, and says which one is missing, so an app that needs it fails when it opens rather than on its first call. The site lists the services it runs in kernel.json (docs/layers.md). |
| `provides` | Optional. Up to 5 services the plugin provides, by name: { mail: { description, methods: { send: { args?, returns?, description, needs? } } } }. Each needs the permission provide:<name>, and the plugin answers its calls with ctx.provide (shared plugins only, not scope "tab"). Other plugins call it with ctx.call(name, method, ...args) and the permission <name>, or what a method's `needs` says. A name the kernel or another plugin already has is refused. See docs/layers.md. |
| `files` | Optional. Up to 20 other files next to the plugin that it needs, such as its templates and images: names like countdown.html, or paths in a folder beside it like plugin-editor.templates/card.js (up to four folders deep, and the first folder's name has a dot in it, so it can never be another app's folder). They are copied with it when a person adds it to an app. |
| `standIn` | Optional, with the ui permission. { slot, key, html }: a view the kernel draws in the plugin's place, at the slot and key the plugin will draw its own, until the person first does something in it. The plugin starts then, draws its own view over it, and hears what they did once it has (so it listens before it first draws). For a plugin that is a panel behind a button: the button costs nothing until it is opened. `html` is at most 2,000 characters. |
| `code` | Optional, for a plugin the app itself links that runs in the browser (never one a person adds). A .js file beside the plugin that holds the rest of its code, such as panel.code.js: the plugin's own file is then only `export const manifest = {…}`, and the other file has `export default function (ctx) {…}` and everything it uses. The page reads the two as one file when the plugin starts. With a `standIn`, an app that links the plugin fetches only its manifest until the person first uses it. |

Reserved ids, which no plugin can take:

- `account`
- `agents`
- `audio`
- `authoring`
- `bus`
- `commands`
- `data`
- `debug`
- `device-model`
- `email`
- `files`
- `folder`
- `follow`
- `game`
- `history`
- `hooks`
- `host`
- `kernel`
- `launch`
- `llm`
- `maker`
- `net`
- `notify`
- `outside`
- `page`
- `plugins`
- `reflect`
- `review`
- `router`
- `schedule`
- `secrets`
- `settings`
- `share`
- `storage`
- `store`
- `sync`
- `tools`
- `transfer`

Paths that belong to the platform, which no plugin can read or write through `files`: `plugins`, `plugin-data`, `plugins.json`, `grants.json`, `changes.json`, `collections`, `user`, `user-plugins.json`, `secrets.json`, `sync`, `server`, `schedule`, `made`, `moves`, `agents`, `bus`, `llm.json`.

## Collections

A plugin declares the collections it owns in its manifest, each with a schema, and reads and writes them through the `data` service without asking. Another plugin needs `data:read:<collection>` or `data:write:<collection>`, and its writes are reviewed. Every write runs `data:beforeWrite:<collection>` (a listener can block it) and then `data:changed:<collection>`; listening to either also needs `data:read:<collection>`. The kernel keeps `id`, `createdAt`, `updatedAt` on every record. Records are kept with the app's data in `collections/<name>.json`.

Schemas are a JSON Schema subset:

| Keyword | Notes |
| --- | --- |
| `type` | string, number, integer, boolean, array or object |
| `title` | The label forms and tables show |
| `description` |  |
| `default` | What a new record's form starts with |
| `enum` | A fixed set of choices; forms show a menu |
| `properties` | The fields of an object |
| `required` | Fields that must be filled in |
| `items` | The schema of each item in an array |
| `minimum` | Numbers |
| `maximum` |  |
| `minLength` | Strings |
| `maxLength` | Over 200 makes a form show a text area |
| `format` | date, date-time, email or uri; forms use the matching input |
| `x-multiline` | true makes a form show a text area |
| `x-ref` | { collection, label? } links a field to another collection's records; forms show a menu and tables show the label |

Views bind to a collection with `<ui-table collection="…">` and `<ui-form collection="…">` (see Components), acting with the rights of the plugin that drew them.

## HTML views

Plugins describe UI as plain HTML, up to 200,000 characters. The host parses it inertly and keeps only what is listed here: no script, no frames, no event attributes, and a `style` attribute keeps only custom properties set to numbers (`style="--pct: 40"`, for sizes from data). Unknown elements are unwrapped, so their text stays. Styling comes from the app's design tokens, so plain HTML already looks like the rest of the app; `class` is for a template file's own `<style>`, which reaches only that plugin's views. Images load from https: only for plugins with the `network` capability; any plugin can use data: images and pictures on this site (by extension, with no ?query). An `<svg>` keeps the elements listed under SVG in views, and a `<canvas id>` is handed to the plugin's worker (ctx.ui.onCanvas).

### Components

| Element | Attributes | What it does |
| --- | --- | --- |
| `<ui-stack>` | direction="row", gap="1"…"6", align="start\|center\|end\|stretch", justify="start\|center\|end\|between", wrap | Lays its children out in a column (or a row) with even spacing. |
| `<ui-grid>` | min="12rem", gap="1"…"6" | As many columns as fit, each at least `min` wide. |
| `<ui-card>` | tone="accent\|ok\|warn\|danger" | A bordered surface for one thing. |
| `<ui-badge>` | tone="neutral\|accent\|ok\|warn\|danger" | A short status word. |
| `<ui-stat>` | label, value, delta, tone | A number with its label, and an optional change. |
| `<ui-empty>` | heading | What to show when there is nothing yet; put a sentence and a button inside. |
| `<ui-table>` | collection, columns="title,author", sort="title\|-title", empty, row-action, deletable, filterable, page-size | A sortable table of a collection's records, kept up to date. The first column becomes a button that sends `row-action` with the record's id; `deletable` adds a Delete button; `filterable` adds a search box; `page-size` pages the rows. Acts with the rights of the plugin that drew it. |
| `<ui-form>` | collection, fields="title,author", record, submit, action | A form built from the collection's schema: labels, input types, required fields and errors from the kernel's checks, beside the control they are about. A list field gets a row per item with Add and Remove buttons, and a group gets a fieldset, two levels deep. Saves a new record, or edits `record`; sends `action` with the saved record's id. |
| `<ui-toolbar>` |  | A row of controls that wraps, with the last group pushed to the end by a ui-spacer. |
| `<ui-spacer>` |  | Takes up the free space in a row. |
| `<ui-code>` | name, label, rows="20", readonly, revision | A plain code editor: a textarea with line numbers, where Tab indents (Escape, then Tab, leaves it). Its text content is the starting code; edits survive redraws until `revision` changes. In a `form` it is sent under its `name`. |
| `<ui-editor>` | name, label, placeholder, readonly, revision, action, selection-action, paste-action, drop-action, select="from,to", annotations, spellcheck="true", words | A Markdown editor (CodeMirror): styled as you type, with undo, search and Tab to indent. Its text content is the starting text; edits survive redraws until `revision` changes, and then the new text goes in as an edit. `action` is sent with the text after a pause in typing, `selection-action` with { from, to, text }, and `paste-action` and `drop-action` take pastes and drops for the plugin to put in ({ from, to, text, html, files }). `select` selects a range; `annotations` is JSON [{ from, to, severity, message }] to underline. `spellcheck="true"` turns the browser's spell check on, and `words` is a JSON list of words it should accept (where the browser has a custom dictionary). |
| `<ui-commands>` | label, open-keys="Mod+K", run, no-button, message, message-at | A command palette: a button (and the `open-keys` shortcut) opens a searchable list of the commands inside it, each a `<button data-command="name" data-keys='["Mod+B","Shift+N"]' data-group data-description>Title</button>`. Picking one, or pressing one of its keys anywhere on the page, sends `run` with its name. `message` is announced briefly whenever `message-at` changes. |
| `<ui-diagram>` | label | A Mermaid diagram: its text content is the diagram, in Mermaid's language (flowchart, sequenceDiagram, …). `label` says what it shows, for screen readers. Mermaid loads the first time one is drawn. |
| `<ui-markdown>` | src, pages="/docs/", repo, sets-title, compact | A Markdown file in the template's folder (or below it), drawn as a page, with ```mermaid blocks as diagrams. Raw HTML in it shows as text. `pages` is a folder whose .md files are this app's screens (links to them drop .md); `repo` is where links to source go; `sets-title` makes its first heading the page's title; `compact` is for a list of contents. |
| `<ui-debug>` | corner="bottom-left\|bottom-right\|top-left\|top-right\|inline", problems, label, toggle | A bug button that stays on screen and opens a panel holding the element's content. `problems` is a count shown on the bug; `toggle` is sent with true or false as the panel opens and closes. A button inside with `data-copy="name"` copies the text of the element with `data-copy-source="name"`, headed with the page's address, browser and time. |
| `<ui-dialog>` | open, label, close | A modal sheet that opens above the page when `open` is present (e.g. `open="{{editing}}"`), titled `label`. Closing it (×, Escape, a click outside, or a child with `data-close`) sends the `close` action. |
| `<ui-panel>` | label, toggle, reopen | A button labelled `label` that opens a panel above the page, holding the element's content; where the button sits is up to the slot. `toggle` is sent with true or false as the panel opens and closes. A button inside with `data-close` closes the panel as well as sending its action; a new value of `reopen` opens it again. |
| `<ui-preview>` | app="<name>", revision, label | A working copy of an app the person made in the browser (std/maker/), from /apps/<name>/, in a frame, with a link to open it in its own tab. Changing `revision` opens it again. |
| `<ui-dictation>` | action, label, lang | A button that listens, with the browser's speech recognition, while it is pressed in. `action` is sent with { listening: true } when the microphone is on, { text, final } for what it hears (final: false while a phrase is still changing), and { listening: false, error? } when it stops. Disabled, saying why, in a browser without speech recognition. |
| `<ui-site-preview>` | address="http://localhost:1313/…", revision, label, action | A page from a web server on the person's own device (localhost, 127.0.0.1), such as a site's `hugo server`, in a frame; any other address isn't shown. It checks the server first, and sends `action` with "up", "down" or "blocked" (the browser won't let the site reach the device). Changing `revision` checks again and reloads it. |
| `<ui-summarizer>` | action, label, kind, length, context, lang, subject | A button that summarises its text content on the device, sending `action` with { text } or { error } (see elements/ui-summarizer.html). |
| `<ui-waveform>` | peaks="-12,30,…", duration, select="from,to", action, playing="at,from,to", label | A sound's waveform, from `peaks` (a low and a high from -100 to 100 for each column) and its `duration` in seconds. Dragging across it (or Shift and the arrow keys) picks a part, sent as `action` with { from, to } in seconds; a click sends a cursor. `select` sets the part shown as picked; `playing` runs a playhead from `from` to `to` starting at `at` (ms since the epoch). |

### Actions

- A click on an element with `data-action` sends that action, with `data-value` as the value if it has one.
- An `input`, `select` or `textarea` with `data-action` sends it when the change is committed, with the new value (a boolean for a checkbox, a number for a number). Add `data-live` to send it as the person types, after a 300 ms pause.
- A `form` with `data-action` sends it on submit, with `{ name: value }` for every named field.
- A submit button with `data-action` of its own, in such a form, sends its action instead, with the same fields.
- An element with `data-drag="<item>"` can be picked up, and dropping it on an element with `data-drop="<action>"` sends that action with `{ item, value, before? }`: `value` is the drop place's `data-value`, and `before` the `data-drag` of the item it landed on. Drags stay inside the view; `data-dragging` and `data-over` mark them for CSS. Offer the same move with a button too.
- Give repeated elements a `key` attribute so an update moves them instead of redrawing them; focus, typing and scroll survive updates either way.

### Plain elements

Allowed on every element: `title`, `role`, `hidden`, `lang`, `dir`, `tabindex`, `key`, `class`, `aria-*` and `data-*`. Input types: `text`, `search`, `email`, `url`, `tel`, `number`, `range`, `date`, `time`, `datetime-local`, `month`, `week`, `color`, `checkbox`, `radio`, `hidden`.

| Element | Its own attributes | Notes |
| --- | --- | --- |
| `<div>` |  | A block |
| `<span>` |  | An inline run |
| `<p>` |  | A paragraph |
| `<h1>` |  | Headings; the host styles them to the app's scale |
| `<h2>` |  |  |
| `<h3>` |  |  |
| `<h4>` |  |  |
| `<strong>` |  | Text styles |
| `<em>` |  |  |
| `<small>` |  |  |
| `<code>` |  |  |
| `<pre>` |  |  |
| `<kbd>` |  |  |
| `<mark>` |  |  |
| `<s>` |  |  |
| `<sub>` |  |  |
| `<sup>` |  |  |
| `<br>` |  |  |
| `<hr>` |  |  |
| `<blockquote>` |  |  |
| `<a>` | `href` | A link; opens in a new tab. href must be https:, http:, mailto:, # or relative. A relative one (book/42, ./) stays on this site and opens in the same tab: a link to a screen of the app moves to it without loading the page (see the router service) |
| `<img>` | `src`, `alt`, `width`, `height`, `loading` | An image; src must be https: (with the network permission), a data: image, or a picture on this site with no ?query |
| `<figure>` |  |  |
| `<figcaption>` |  |  |
| `<ul>` |  | Lists |
| `<ol>` | `start`, `reversed` |  |
| `<li>` |  |  |
| `<dl>` |  |  |
| `<dt>` |  |  |
| `<dd>` |  |  |
| `<table>` |  | Tables; styled to the app's tokens |
| `<caption>` |  |  |
| `<thead>` |  |  |
| `<tbody>` |  |  |
| `<tfoot>` |  |  |
| `<tr>` |  |  |
| `<th>` | `colspan`, `rowspan`, `scope` |  |
| `<td>` | `colspan`, `rowspan` |  |
| `<section>` |  | Grouping |
| `<header>` |  |  |
| `<footer>` |  |  |
| `<article>` |  |  |
| `<aside>` |  |  |
| `<nav>` |  |  |
| `<details>` | `open` | A disclosure, with summary |
| `<summary>` |  |  |
| `<form>` | `novalidate` | A form; with data-action, submitting it sends the action with every named field's value |
| `<label>` | `for` | Form controls; with data-action, a change sends the action with the new value |
| `<input>` | `type`, `name`, `value`, `placeholder`, `checked`, `disabled`, `readonly`, `required`, `min`, `max`, `step`, `minlength`, `maxlength`, `pattern`, `autocomplete`, `id` |  |
| `<select>` | `name`, `disabled`, `required`, `multiple`, `id` |  |
| `<option>` | `value`, `selected`, `disabled` |  |
| `<textarea>` | `name`, `placeholder`, `disabled`, `readonly`, `required`, `rows`, `minlength`, `maxlength`, `id` |  |
| `<button>` | `type`, `disabled`, `name`, `value` | A button; with data-action, a click sends the action (and data-value, if set) |
| `<fieldset>` | `disabled` |  |
| `<legend>` |  |  |
| `<progress>` | `value`, `max` |  |
| `<meter>` | `value`, `min`, `max`, `low`, `high`, `optimum` |  |
| `<time>` | `datetime` |  |
| `<abbr>` |  |  |
| `<svg>` | `viewBox`, `preserveAspectRatio`, `width`, `height`, `focusable` | A drawing: see SVG in views |
| `<canvas>` | `id`, `width`, `height`, `pointer` | Drawn on by the plugin's worker: ctx.ui.onCanvas(id, (canvas, theme) => …). With `pointer`, taps and drags arrive as canvas:pointer events. Needs scope "tab" |
| `<slot>` | `name` | A room in this view that other plugins fill: `<slot name="<your plugin id>.<room>" data-id="…">`. The name must start with the plugin's own id and a dot; data-* attributes tell the plugins that fill it which thing it is for (page.slots). What it holds is shown until a plugin draws there. See docs/guide/slots-and-transforms.md |

### SVG in views

An `<svg>` keeps these elements and drops anything else with its content (no script, foreignObject, image, a or animation). Inside it, `<template for>` and `<template if>` work as elsewhere, so shapes can come from data. Attributes allowed on them, besides the ones allowed on every element: `viewBox`, `preserveAspectRatio`, `width`, `height`, `x`, `y`, `x1`, `y1`, `x2`, `y2`, `cx`, `cy`, `r`, `rx`, `ry`, `fx`, `fy`, `fr`, `d`, `points`, `pathLength`, `transform`, `dx`, `dy`, `rotate`, `textLength`, `lengthAdjust`, `startOffset`, `side`, `method`, `spacing`, `fill`, `fill-opacity`, `fill-rule`, `stroke`, `stroke-width`, `stroke-linecap`, `stroke-linejoin`, `stroke-miterlimit`, `stroke-dasharray`, `stroke-dashoffset`, `stroke-opacity`, `opacity`, `color`, `paint-order`, `vector-effect`, `shape-rendering`, `visibility`, `display`, `clip-path`, `clip-rule`, `mask`, `filter`, `marker-start`, `marker-mid`, `marker-end`, `overflow`, `font-family`, `font-size`, `font-weight`, `font-style`, `text-anchor`, `dominant-baseline`, `alignment-baseline`, `letter-spacing`, `word-spacing`, `text-decoration`, `offset`, `stop-color`, `stop-opacity`, `gradientUnits`, `gradientTransform`, `spreadMethod`, `patternUnits`, `patternContentUnits`, `patternTransform`, `clipPathUnits`, `maskUnits`, `maskContentUnits`, `markerWidth`, `markerHeight`, `markerUnits`, `refX`, `refY`, `orient`, `filterUnits`, `primitiveUnits`, `in`, `in2`, `result`, `stdDeviation`, `edgeMode`, `mode`, `type`, `values`, `operator`, `k1`, `k2`, `k3`, `k4`, `flood-color`, `flood-opacity`, `color-interpolation-filters`, `href`, `focusable`. `href` (on use and textPath) and `url()` (in fill, stroke, clip-path, mask, filter and markers) may only name an `#id` in the same view.

| Element | Notes |
| --- | --- |
| `<svg>` | The drawing; give it a viewBox, and role="img" with aria-label (or a <title>) when it means something |
| `<g>` | A group, to move, style or label shapes together |
| `<path>` | Shapes: path (d=), rect, circle, ellipse, line, polyline and polygon (points=) |
| `<rect>` |  |
| `<circle>` |  |
| `<ellipse>` |  |
| `<line>` |  |
| `<polyline>` |  |
| `<polygon>` |  |
| `<text>` | Text, and runs of it |
| `<tspan>` |  |
| `<textPath>` | Text along a path: href="#<path id>" |
| `<title>` | What it shows, for screen readers and as a tooltip |
| `<desc>` |  |
| `<defs>` | Things used by reference: gradients, clips, masks, markers, patterns, symbols, filters |
| `<symbol>` |  |
| `<use>` | A copy of something in this view: href="#<id>" |
| `<linearGradient>` | Gradients, used as fill="url(#<id>)" |
| `<radialGradient>` |  |
| `<stop>` |  |
| `<pattern>` |  |
| `<clipPath>` |  |
| `<mask>` |  |
| `<marker>` |  |
| `<filter>` | Simple filters: blur, offset, shadow, colour matrix, flood, blend, composite and merge |
| `<feGaussianBlur>` |  |
| `<feOffset>` |  |
| `<feDropShadow>` |  |
| `<feColorMatrix>` |  |
| `<feFlood>` |  |
| `<feBlend>` |  |
| `<feComposite>` |  |
| `<feMerge>` |  |
| `<feMergeNode>` |  |

## Views and slots

| View | Shape |
| --- | --- |
| `html` | { html }: plain HTML (see HTML views). The usual way to build UI; a string passed to ctx.ui.render becomes one. |
| `template` | { src, id, data? }: a template from an .html file next to the plugin, filled with data. Made by ctx.ui.views(file).render(). |
| `stack` | { children, direction? }: views in a column, or a row. |
| `heading` | { text } |
| `text` | { text, title?, tone? }: tone is muted, error or ok. |
| `button` | { label, action, primary? }: sends `action` when pressed. |
| `list` | { items: [{ label, action, selected? }] } |
| `textarea` | { name, value, action, placeholder? }: sends `action` with the text as the person types. |
| `canvas` | { id, width, height }: the plugin receives an OffscreenCanvas through ctx.ui.onCanvas. |
| `diff` | { lines: [{ op, text }] }: a line diff; op is same, add or del. |
| `field` | { name, label, kind, value, action, options?, description? }: kind is text, number, checkbox or select; sends `action` with the new value. |

| Slot | Where |
| --- | --- |
| `nav` | The column on the left. |
| `main` | The middle of the page. Review cards appear here too. |
| `side` | The column on the right, where the plugins panel is. |
| `status` | The bar at the bottom. |
| `devtools` | Inside the trace panel, under its buttons. |

## Commands

For devtools and tests, from the page: `window.__host.command(name, arg)`.

| Command | What it does |
| --- | --- |
| `plugins-panel` | Asks for the workbench's plugins panel, which the kernel draws only in pages that asked. |
| `bench` | (n) Times a hook round trip to a plugin worker against one answered in the kernel. |
| `reload-test` | (n) Reloads word-count n times and counts listeners and workers before and after. |
| `counts` | How many entries each list, map and set the kernel keeps has now, by where it is kept: read before and after a change to find what it left behind. |
| `reload` | (id) Restarts a plugin's workers. |
| `install` | (source) Installs a plugin and keeps it with the data. |
| `uninstall` | (id) Removes a plugin kept with the data. |
| `trace` | () The most recent trace events. |
| `changes` | () The change log. |
| `sync` | () In a page at /s/<space>/…: this copy of the space's sync, as { seq, connected, pending, drafts }; elsewhere { space: false }. |
| `fetched` | () The addresses of the files the kernel itself has fetched (its modules, mostly), so a page on its first visit can have the service worker keep them for offline. |
| `modules` | () Each kernel module the site lists (kernel.json): { name, running, unused }. A module runs once something it adds is used; `unused` is what its manifest lists that it hasn't added. |
| `reference` | () This reference, as { data, markdown }. |
| `user:list` | ({ app }) The person's own plugins for an app: each file, its manifest's id, name, permissions and places, and whether it is on. |
| `user:add` | ({ app, files: [{ name, data }] } or { app, url }) Adds plugins (.js) and the files they bring to an app's user folder; from a URL on this site, the files its manifest lists come too. They start off. |
| `user:on` | ({ app, id }) Turns a user plugin on, and opens the app again in every tab that has it open. |
| `user:off` | ({ app, id }) Turns a user plugin off, and opens the app again in every tab that has it open. |
| `user:remove` | ({ app, id }) Removes a user plugin and the files it lists. |
| `user:share` | ({ app, id }) In a space: shares one of the person's own plugins with every member (it reaches them turned off). |
| `user:unshare` | ({ app, id }) In a space: stops sharing a space plugin. It goes from the other members' devices and stays here as the person's own. |
| `place:ask` | ({ app, plugin, place, target, what }) Asks the person, on a review card, to let a plugin change a place the author marked review. |
| `place:unlock` | ({ app, plugin, place }) Lets a plugin into a place the author locked, because the person said so. |
| `place:move` | ({ app, plugin, place, to }) Moves a plugin's place to where the person put it in arrange mode: to is { at, put, order? }, or null to put it back (src/kernel/moves.ts). |
| `place:lock` | ({ app, plugin, place }) Takes that back. |
| `route` | ({ method, path, query, form }) Answers a request with the plugin route for it, or null. The service worker sends these through a tab. |
