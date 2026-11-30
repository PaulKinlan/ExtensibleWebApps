// The security page and the guides say what the code does for the site's own defences, and keep saying
// it: the day of https-only, code scanning, the limits on the keys a site holds, and the fingerprint
// check on plugins added from the site. Numbers a page quotes are read from the code, so a change to
// one without the other fails here. No browser.
import { existsSync, readFileSync } from "node:fs";
import { ACCOUNT_DAILY_CAP, SPACE_DAILY_CAP } from "../../src/server/auth/secret-use.ts";

const ROOT = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), "utf8");

export default async function ({ check }) {
  const security = read("docs/security.md");
  const pages = ["site-keys", "plugin-fingerprints", "streaming-answers", "checking-a-draft"];
  const index = read("docs/guide/README.md");
  const contents = read("docs/contents.md");
  const llms = read("public/llms.txt");
  const unlisted = pages.filter((p) => !existsSync(new URL(`docs/guide/${p}.md`, ROOT)) || !index.includes(`(${p}.md)`) || !contents.includes(`(guide/${p}.md)`) || !llms.includes(`/docs/guide/${p}.md)`));
  check("the guides for site keys, plugin fingerprints, streaming answers and checking a draft exist, and the guide's list, the docs' contents and llms.txt link each", !unlisted.length, unlisted.join(", "));

  // Https only: the page quotes the header as public/_headers sends it.
  const sent = /^\s*Strict-Transport-Security:\s*(.*)$/m.exec(read("public/_headers"))?.[1].trim() ?? "";
  check(
    "docs/security.md says how long browsers keep to https, as _headers sends it, and that longer, subdomains and preload are the domain owner's to decide",
    !!sent && security.includes(`Strict-Transport-Security: ${sent}`) && /includeSubDomains/.test(security) && /preload/.test(security) && /domain owner/.test(security),
    sent,
  );

  // Code scanning: the workflow is there, runs on main and weekly and never on a pull request, and the page links it.
  const workflow = existsSync(new URL(".github/workflows/code-scanning.yml", ROOT)) ? read(".github/workflows/code-scanning.yml") : "";
  const triggers = /^on:\n((?:[ \t]+.*\n|\n)+)/m.exec(workflow)?.[1] ?? "";
  check(
    "code scanning (CodeQL for JavaScript and TypeScript) runs when main changes and weekly, not on pull requests, with no secrets, and docs/security.md links it",
    /github\/codeql-action\/init@/.test(workflow) && /languages: javascript-typescript/.test(workflow) && /branches: \[main\]/.test(triggers) && /cron:/.test(triggers) && !/pull_request/.test(triggers) && !/secrets\./.test(workflow) && /security-events: write/.test(workflow) && security.includes("(../.github/workflows/code-scanning.yml)"),
    triggers.trim(),
  );

  // The limits on a site's keys: the guide's numbers are the code's, and the security page says who is limited.
  const keys = read("docs/guide/site-keys.md");
  check(
    "the site keys guide gives the code's limits for a space and for an account's spaces, with the settings that change them, and docs/security.md names all three limits",
    keys.includes(`| ${SPACE_DAILY_CAP} | \`DEPLOYMENT_SECRET_SPACE_DAILY_CAP\``) && keys.includes(`| ${ACCOUNT_DAILY_CAP} | \`DEPLOYMENT_SECRET_ACCOUNT_DAILY_CAP\``) && /for each plugin in a space, for each space, and for all the spaces one account owns/.test(security) && security.includes("(guide/site-keys.md)"),
  );
  const stale = [security, read("docs/guide/keys-and-requests.md")].filter((text) => /Keys the deployment provides[^.]*aren't there yet|A server holding an app's key[^.]*isn't there yet/.test(text));
  check("no page still says a site can't hold keys for its server plugins", !stale.length);

  // Fingerprints: the guide says a mismatch is looked at once more, as the kernel does, and quotes the kernel's own words to the person.
  const prints = read("docs/guide/plugin-fingerprints.md");
  const kernel = read("src/kernel/user-plugin-changes.ts");
  const told = /wasn't added\. Its file on this site \(\$\{href\.pathname\}\) isn't the one the site's plugin list describes[^`]*/.exec(kernel)?.[0] ?? "";
  const quoted = told.replace("${href.pathname}", "/packages/world-clock/world-clock.js");
  check(
    "the fingerprints guide says a mismatch is checked once more against the server before an add is refused (as the kernel does, with cache: \"reload\"), and quotes what the person is told",
    /checked once more against the server/.test(prints) && prints.includes('cache: "reload"') && kernel.includes('{ cache: "reload" }') && prints.includes("registry:revalidated") && kernel.includes("registry:revalidated") && !!told && prints.includes(quoted) && security.includes("(guide/plugin-fingerprints.md)"),
    quoted.slice(0, 120),
  );

  // Checking a draft: the guide's fields are the ones authoring.check answers with.
  const draft = read("docs/guide/checking-a-draft.md");
  const authoring = read("src/kernel/authoring.json");
  check("the guide to checking a draft describes `replaces` and `note`, which authoring.check answers with", /replaces\?: \{ id, name \}, note\?/.test(authoring) && /`replaces`/.test(draft) && /`note`/.test(draft));
}
