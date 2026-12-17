import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const CLIENT_BUNDLE = resolve("dist/client.js");
const CLIENT_STYLES = resolve("dist/style.css");
const CLIENT_ID = "@huliux/dsh-asr-plugin";

interface RegisteredModule {
  readonly id: string;
  readonly factory: unknown;
  readonly meta?: () => { readonly stylesheets?: Record<string, { text: (context: { asset(reference: string): string }) => string }> };
}

function registerClientBundle(): RegisteredModule {
  let registered: RegisteredModule | undefined;
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(module: RegisteredModule) { registered = module; },
      },
    },
  };
  // DSH loads this browser bundle for its registration side effect. No DOM is
  // supplied here: emitting a <style> during registration is exactly what the
  // 0.3 metadata contract replaces.
  vm.runInNewContext(readFileSync(CLIENT_BUNDLE, "utf8"), sandbox, { filename: CLIENT_BUNDLE });
  if (registered === undefined) throw new Error("client module was not registered");
  return registered;
}

describe.skipIf(!existsSync(CLIENT_BUNDLE))("built DSH 0.3 client artifact", () => {
  it("registers stylesheet metadata instead of injecting a DOM style element", () => {
    const registered = registerClientBundle();
    expect(registered.id).toBe(CLIENT_ID);
    expect(typeof registered.factory).toBe("function");
    expect(typeof registered.meta).toBe("function");
    const stylesheets = registered.meta!().stylesheets;
    expect(Object.keys(stylesheets ?? {})).toEqual(["dist/style.css"]);
    expect(stylesheets?.["dist/style.css"]?.text({ asset: (reference) => reference }))
      .toBe(readFileSync(CLIENT_STYLES, "utf8"));
  });

  it("leaves no legacy <style data-plugin-css> injection in the artifact", () => {
    const source = readFileSync(CLIENT_BUNDLE, "utf8");
    expect(source).not.toContain("data-plugin-css");
    expect(source).not.toContain("document.head.appendChild");
    expect(source).toMatch(/meta:\s*\(\)\s*=>\s*\(\{\s*stylesheets:/);
  });
});
