// The site's Fabric address (src/server/cloudflare/fabric-site.ts): the server's to answer, never an
// app's screen or a kept copy.

export default {
  name: "fabric",
  prefix: "/_fabric",
  /** @param {Request} request @param {URL} url */
  async handle(request, url) {
    return /^\/_fabric(\/|$)/.test(url.pathname) ? fetch(request) : undefined;
  },
};
