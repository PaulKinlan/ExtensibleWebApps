// This site's Fabric address, /_fabric (docs/server.md): the source it runs, and a place to leave a
// change or a message for its owner. fabric.ts is the protocol; this is what the site says in it, and
// where it is kept: one Durable Object, `Fabric`, with its own SQLite database.
//
// Nothing sent here runs, and nothing here can reach a space or an account.

import { DurableObject } from "cloudflare:workers";
import { type FabricSite, handleFabric, isFabricPath, sqlDatabase } from "./fabric.ts";

const SITE: FabricSite = {
  name: "Extensible Web Apps",
  about: "Extensible Web Apps is a platform for web apps that the people using them can change: a small kernel, plus plugins.",
  licence: "Apache-2.0",
  fork: `Run your own copy of Extensible Web Apps (Apache-2.0)

  git clone https://github.com/PaulKinlan/ExtensibleWebApps
  cd ExtensibleWebApps
  npm install
  npm run build
  npx wrangler dev

To deploy it to your own Cloudflare account, change these in wrangler.jsonc, then run
npx wrangler deploy:
  - name: your Worker's name
  - vars: AUTH_PROVIDERS to "[]", and remove EMAIL_FROM
  - send_email: remove it

To make an app of your own instead, with the platform as a dependency:
  npm create extensible-app my-app`,
  data: {
    description: "The catalogue of the platform's packages. What people keep in their apps is theirs, and isn't here.",
    links: { packages: "/packages/catalog.json", guide: "/llms.txt" },
  },
  examplePath: "sw.js",
};

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** The site only: one app's Worker (scripts/deploy-app.mjs) names its app here, and has no Fabric address. */
  EXTENSIBLE_APP?: string;
  FABRIC?: DurableObjectNamespace<Fabric>;
  /** Secrets: the Cloudflare Access application on /_fabric/admin, which does not exist without them. */
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  /** Secret: who Access must name for them to be the owner. Without it the owner page refuses everyone. */
  ACCESS_OWNERS?: string;
  /** Who is mailed when something arrives, if anyone: it needs EMAIL and EMAIL_FROM too. */
  FABRIC_NOTIFY_TO?: string;
  EMAIL?: { send(message: { to: string[]; from: string; subject: string; text: string }): Promise<unknown> };
  EMAIL_FROM?: string;
}

export class Fabric extends DurableObject<Env> {
  private db = sqlDatabase(this.ctx.storage.sql);

  async fetch(request: Request): Promise<Response> {
    const { ASSETS, EMAIL, EMAIL_FROM: from, FABRIC_NOTIFY_TO: to } = this.env;
    return handleFabric(request, SITE, {
      db: this.db,
      asset: (path) => ASSETS.fetch(new Request(new URL(`/_fabric-source/${path}`, request.url))),
      // Set by Cloudflare, over anything the client sent.
      peer: request.headers.get("cf-connecting-ip"),
      access: this.env,
      ...(EMAIL && from && to && { notify: (subject: string, text: string) => EMAIL.send({ to: [to], from, subject, text }) }),
    });
  }
}

/** The answer to a request for the site's Fabric address; undefined when it is for something else. */
export function fabric(request: Request, env: Env): Promise<Response> | undefined {
  if (!env.FABRIC || env.EXTENSIBLE_APP || !isFabricPath(new URL(request.url).pathname)) return undefined;
  return env.FABRIC.getByName("fabric").fetch(request);
}
