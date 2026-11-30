// The kernel modules kernel.json lists, in order, made by the build (vite.kernel-modules.ts): each one's
// manifest, and the module itself or a way to fetch it.
declare module "virtual:kernel-modules" {
  const modules: import("./modules").ModuleEntry[];
  export default modules;
  /** The hook limits kernel.json sets (its `hooks`), checked by the build; the rest keep PLUGIN_HOOKS' defaults. */
  export const hookLimits: Partial<typeof import("./hooks").PLUGIN_HOOKS>;
}

// Every method agents may call as a tool, of every service whose code isn't running until it is used, by service:
// made by the build from the modules' manifests and the core's two (vite.kernel-modules.ts). Only what lists tools
// reads it (std/tools/described.ts), so it is no part of the kernel's own file.
declare module "virtual:tool-index" {
  const index: Record<string, Record<string, Pick<import("./remote").MethodDoc, "returns" | "description" | "needs" | "reviewed" | "params">>>;
  export default index;
}

// A service's methods as the manifest beside its code describes them (std/<name>/module.json, and for the core's
// authoring and net, src/kernel/<name>.json): the build checks their shape (vite.kernel-modules.ts).
declare module "*/module.json" {
  export const methods: Record<string, Record<string, import("./remote").MethodDoc>>;
}
declare module "*/authoring.json" {
  export const methods: Record<string, Record<string, import("./remote").MethodDoc>>;
}
declare module "*/net.json" {
  export const methods: Record<string, Record<string, import("./remote").MethodDoc>>;
}
