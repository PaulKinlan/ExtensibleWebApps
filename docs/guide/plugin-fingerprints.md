# Plugin fingerprints

When a person adds a plugin from the site ([the plugin registry](plugin-registry.md)), the kernel checks that the file it was given is the file the site's list describes. Each entry in `/packages/index.json` carries a fingerprint of its plugin's files, and a plugin whose files don't match is not added.

This page says what the fingerprint is, when it is checked, and why a mismatch is checked once more against the server before anything is refused.

## What it is

The build writes one line for each plugin it offers ([scripts/packages.mjs](../../scripts/packages.mjs)):

```json
{ "id": "world-clock", "href": "/packages/world-clock/world-clock.js", "version": "1.2.0", "integrity": "sha256-3q2+7w…" }
```

`integrity` is a SHA-256 hash, written as `sha256-` and the hash in base64. For a plugin that is one file, it is the hash of that file. For one whose manifest lists `files` (its templates, say), it is the hash of the plugin's file followed by each listed file in name order, each with its name and length before it, so a file can't be swapped, renamed, shortened or dropped without the fingerprint changing.

Nothing is committed and nothing is run by hand: the list is made from the files each time the site is served or built ([Adding a package](plugin-registry.md#adding-a-package)).

## When it is checked

Every time a plugin is added from an address on the site: Customize's **Add to this page**, an `#add=<id>` link, a sample. The kernel fetches the plugin's file and the files it lists, works out the same hash ([`computeIntegrity`](../../src/kernel/user-plugin-changes.ts)), and compares it with the list's.

- **They match:** the review card is shown as usual. The fingerprint and the plugin's `version` are kept with the person's copy.
- **The plugin isn't in the list** (a file of the app's own, a sample): there is nothing to compare, and the review card is what stands between the code and the person, as before.
- **They differ:** the kernel looks again, as below.

The fingerprint doesn't replace the review. It says the code on the card is the code the site meant to offer; the person still decides whether to run it.

## A mismatch is checked once more against the server

A mismatch usually has an innocent cause. The service worker answers each file from the copy it kept on an earlier visit, or from the server if it kept none. Just after the site is deployed, a page can hold the old list and get the new plugin file, or the other way round, with nothing wrong with either.

So before refusing, the kernel asks for both once more, as the server has them now: the list and every file of the plugin, with `cache: "reload"`, which goes past the service worker's copies and the browser's own cache.

1. If the fresh file matches the fresh list, the plugin is added. The trace notes `registry:revalidated`, with which of the two had been out of date.
2. If they still differ, the plugin is refused. Both fingerprints are in the trace as `registry:integrity`, for whoever runs the site.
3. If the list can't be fetched now (the device is offline), the first comparison stands, and the plugin is refused.

The same second look happens when the first read fails outright: a kept copy of a plugin's file can list a file the site no longer has.

It is one more look, not a loop: a file that really was changed on the server, or on the way, is still refused.

## What the person sees

> World clock wasn't added. Its file on this site (/packages/world-clock/world-clock.js) isn't the one the site's plugin list describes, so it may have changed since you opened this page. Reload the page and try again. If it still isn't added, tell whoever runs this site that its plugin list is out of date. (Integrity check failed.)

For whoever runs the site: a refusal that survives a reload means the deployed `packages/index.json` and the deployed files are from different builds. Build and deploy again, so both come from one build.

## What it doesn't do

- **It isn't a signature.** The list and the files come from the same site, so someone who can change both can make them agree. It catches a file that was changed, cut short or mixed between versions on the way, not a site that was taken over. Signed plugins are on the [security model](../security.md)'s list of what isn't there yet.
- **It doesn't cover plugins an app links.** Those are the app author's own files, loaded with the page.

The checks are in [`tests/checks/registry-backup.mjs`](../../tests/checks/registry-backup.mjs), and [`tests/checks/two-deploys.mjs`](../../tests/checks/two-deploys.mjs) visits a site before and after a deploy that changes a plugin, and adds it with the old service worker still in control.
