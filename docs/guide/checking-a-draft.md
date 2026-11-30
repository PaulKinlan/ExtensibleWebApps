# Checking a draft before saving it

A plugin that writes plugins (the [plugin editor](../../std/plugin-editor.js), the [Builder agent](agents.md), an agent of your own with `plugins:author`) can ask the kernel to read a draft before the person is shown anything: `authoring.check(code)`. It runs nothing. It reads the manifest the way the kernel will when the plugin is saved, and says what it found.

```js
const result = await ctx.call("authoring", "check", code);
```

A draft the kernel would refuse comes back with the reason, in words to act on:

```js
{ ok: false, error: "`id` must be lowercase letters, digits and dashes, starting with a letter" }
```

One it would accept comes back with what the person will be shown:

```js
{
  ok: true,
  manifest: { id: "reading-goal", name: "Reading goal", description: "…", scope: "shared" },
  permissions: [{ name: "data:read:books", about: "Read the books records, and hear when they change." }],
}
```

`permissions` has each one in the kernel's own words, the same the review card uses. Needs `plugins:read`.

## `replaces` and `note`: a draft that would take a plugin's place

A person's plugin with the same id as one of the app's own plugins **replaces it in that app**: the app's plugin is switched off there and the person's copy runs in its place. That is how someone changes a plugin an app came with. It is also an easy mistake for a model: asked for "a reading goal", it names its draft `library`, and saving it would quietly take the library away.

So when a draft's id belongs to a plugin the app links, and isn't already one of the person's own, the answer says so:

```js
{
  ok: true,
  manifest: { id: "library", … },
  permissions: [ … ],
  replaces: { id: "library", name: "Library" },
  note: 'The id "library" belongs to Library, a plugin this app already has. Saving this would switch that plugin off here and run this one in its place. Give this one a different id, unless replacing Library is what was asked for.',
}
```

- **`replaces`** is for code: the id and name of the app's plugin that saving would replace. It is absent when nothing would be replaced, including when the person is saving a new version of a copy they already made.
- **`note`** is for a model: a sentence that says what would happen and what to do. An agent that passes tool results to its model needs to do nothing more; the Builder's instructions tell it to heed a note.

If you call `check` from your own code, treat `replaces` as a question for the person, not a refusal: ask before saving, or pick another id.

## What the person still sees

`check` is advice for the author of the draft. The person's protection is the review card, which every save shows. When a save would replace one of the app's plugins, the card says so at the top ("your plugins: replaces this app's own Library with your Library") and shows the app's code as the "before" side of the diff, so what is given up is in front of them.

`authoring.save` does not yet ask for a separate "yes, replace it" from the agent: a model that ignores the note can still put the replacing draft in front of the person. The card is what stops it.

The checks are in [`tests/checks/own-id-warning.mjs`](../../tests/checks/own-id-warning.mjs).
