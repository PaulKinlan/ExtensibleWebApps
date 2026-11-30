// What a list of tools reads a service's methods from: the service itself
// when its code is running, and the tool index when it isn't yet.
//
// A kernel module, or one of the core's services that is fetched when first
// used, is a stand-in in the kernel's table until something calls it
// (standIn in src/kernel/remote.ts): it has no methods to read. Listing tools
// used to start every one of them to read their methods, so a page with an
// agent, or one open to outside agents, fetched and ran the whole kernel
// before its first view. The build now makes the tool index from what each
// one's manifest says of its methods (std/<name>/module.json,
// vite.kernel-modules.ts), and the service's own code reads its methods from
// the same manifest, so what is listed before it starts is what it has once
// it runs. Calling a tool starts the one service it belongs to, as any call
// does (callService).
//
// The index is a file of its own, no part of the kernel's or of the tools
// module's: it is fetched the first time tools are listed while a service is
// still waiting to start, so an app whose agent hasn't run yet doesn't pay
// for it. (The outside module lists tools as soon as it starts, and brings
// the index along with its own file: std/outside/live.ts.)
import { part } from "../../src/kernel/part";
import type { MethodDoc, ServiceProvider } from "../../src/kernel/remote";

/** A method as a tool is made from it. */
export type ToolDoc = Pick<MethodDoc, "returns" | "description" | "needs" | "reviewed" | "params">;

let index: Promise<Record<string, Record<string, ToolDoc>>> | undefined;

const fetched = () =>
  (index ??= part("the list of tools", () => import("virtual:tool-index")).then(
    (made) => made.default,
    (error: unknown) => {
      // The next list tries again.
      index = undefined;
      throw error;
    },
  ));

/**
 * How to read each service's methods for making tools of them, without starting any: `(name, provider)` gives the
 * service's own methods when it is running, and the index's when it is waiting to start. A waiting service the
 * index doesn't describe has no method an agent may call.
 */
export async function describer(services: Record<string, ServiceProvider>): Promise<(name: string, provider: ServiceProvider) => Record<string, ToolDoc>> {
  // With every service running, the index is never fetched.
  const waiting = Object.values(services).some((provider) => provider.load) ? await fetched() : {};
  return (name, provider) => (provider.load ? (Object.hasOwn(waiting, name) ? waiting[name] : {}) : provider.methods);
}
