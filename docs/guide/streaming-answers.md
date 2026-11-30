# Streaming answers

A model's answer, or any long answer from a web API, can arrive a piece at a time, so the person reads the first words while the rest is still coming. There are two layers, and most plugins only need the first.

## An answer from a model: `llm.stream`

`llm.stream` takes what `llm.complete` takes, and resolves to the same answer. While it runs, the pieces arrive on the hook `llm:chunk`:

```js
export const manifest = {
  id: "summary",
  name: "Summary",
  permissions: ["ui", "llm"],
};

export default (ctx) => {
  let text = "";
  ctx.on("llm:chunk", ({ streamId, delta, done }) => {
    if (streamId !== "summary-1") return;
    text += delta;
    // ctx.ui.html escapes the text, so markup in an answer is shown, not drawn.
    ctx.ui.render("main", "summary", ctx.ui.html`<p>${done ? text : text + "…"}</p>`);
  });

  ctx.commands.add({ id: "summarise", title: "Summarise" }, async () => {
    text = "";
    const answer = await ctx.call("llm", "stream", { streamId: "summary-1", messages: [{ role: "user", content: "Summarise my week" }] });
    // answer.text is the whole answer, the same as the pieces joined.
  });
};
```

- **`streamId`** is a name the plugin picks, up to 128 characters, to tell its streams apart. Leave it out and the answer names one. Two streams of the same name can't run at once.
- **Only the caller hears its pieces.** `llm:chunk` is sent to the plugin that asked, not to everyone listening, so one plugin can't read another's answer as it arrives. Hearing it needs `llm`, which the caller has.
- **The last piece has `done: true`.** The promise still resolves with the whole answer, its tool calls and its usage, so code that only wants the result can ignore the pieces.
- **Every model works.** A provider that can't stream is asked with `llm:complete`, and its text is sent as pieces anyway, so the plugin is written once.

[Ask the page](../../std/ask-the-page.js) and [Chat](../../std/agents/chat.js) both draw their answers this way.

## An answer from a web API: `net.fetch` with `streamId`

A plugin that calls an API itself can ask for the answer as it arrives, by giving `net.fetch` a `streamId` (up to 256 characters):

```js
ctx.on("net:chunk", ({ streamId, chunk, done }) => {
  if (streamId === "feed-1") show(chunk, done);
});
const answer = await ctx.call("net", "fetch", { url: "https://api.example.com/long", streamId: "feed-1" });
```

- `net:chunk` goes only to the plugin that made the request. Any plugin with `network` or `network:<host>` may hear its own; nothing else needs asking for.
- The promise resolves with the whole text as before, up to 4 MB.
- **A key stays hidden in every piece.** If the API repeats a secret back, it is taken out before a piece is sent, even when the secret falls across two pieces: the kernel holds back the end of a piece that could be the start of a key until the next one arrives ([API keys and web requests](keys-and-requests.md)).
- Pieces are only sent for an answer that succeeded. An error answer comes whole, in the promise.

## Writing a model provider that streams

A provider (a plugin with `provide:llm`, such as the ones in [`std/llm/`](../../std/llm/)) streams by answering `llm:stream` as well as `llm:complete`. It is given the request with a `streamId`, asks its vendor with `net.fetch` and a `streamId` of its own, and passes each piece of text on with `ctx.call("llm", "chunk", streamId, delta)`. Only the provider answering a stream may send its pieces. A provider that returns nothing from `llm:stream` gets the request again as `llm:complete`.

[`std/llm/anthropic.js`](../../std/llm/anthropic.js) shows the whole of it, with the reading of the vendor's events.

## On a space's server

Both work the same in a server plugin. An agent an editor talks to over ACP sends its answer on to the editor as it arrives ([Editors talking to an app's agents](editors-and-agents.md)).

The checks are in [`tests/checks/llm-stream.mjs`](../../tests/checks/llm-stream.mjs).
