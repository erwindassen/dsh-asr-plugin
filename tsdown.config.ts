import type { UserConfig } from "tsdown";

const CLIENT_ID = "@huliux/dsh-asr-plugin";
// Package-relative path used as the stylesheet's stable data-path identity.
const CLIENT_STYLESHEET_PATH = "dist/style.css";
const EXTERNALS = new Set([
  "react", "react/jsx-runtime", "@deepseek-ai/dsh-client-ui-primitives",
  // The sidebar owns the tab registry; bundling a copy would give this plugin a
  // private registry that never sees the tabs DSH opened.
  "@deepseek-ai/dsh-client-ui-sidebar-right",
]);

const config: UserConfig = {
  name: `${CLIENT_ID}/client`,
  entry: { client: "src/client/index.tsx" },
  outDir: "dist",
  format: "cjs",
  platform: "browser",
  target: "es2024",
  clean: false,
  dts: false,
  sourcemap: true,
  css: { minify: true },
  plugins: [{
    name: "dsh-asr-client-stylesheet-meta",
    generateBundle: { order: "post", handler(_, bundle) {
      const css = bundle["style.css"];
      const client = bundle["client.js"];
      if (css?.type !== "asset" || client?.type !== "chunk") throw new Error("CLIENT_CSS_MISSING");
      const text = typeof css.source === "string" ? css.source : new TextDecoder().decode(css.source);
      // DSH 0.3 installs client styles from module metadata and removes them
      // when this plugin is disabled or replaced. The old DOM-injected
      // <style data-plugin> survived replacement and leaked our CSS.
      // tsdown's footer closes the loader call; add `meta` beside `factory`
      // before that call closes, keeping the existing wrapper contract intact.
      const closing = "\n});\n\n//# sourceMappingURL=";
      const at = client.code.lastIndexOf(closing);
      if (at < 0) throw new Error("CLIENT_WRAPPER_MISSING");
      client.code = `${client.code.slice(0, at)},\n\tmeta: () => ({ stylesheets: { ${JSON.stringify(CLIENT_STYLESHEET_PATH)}: { text: () => ${JSON.stringify(text)} } } })\n});\n\n//# sourceMappingURL=${client.code.slice(at + closing.length)}`;
    } },
  }],
  deps: {
    neverBundle: (specifier: string) => EXTERNALS.has(specifier),
    alwaysBundle: (specifier: string) => !EXTERNALS.has(specifier),
  },
  outputOptions: {
    entryFileNames: "client.js",
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(CLIENT_ID)}, factory: (require) => {`,
    footer: "return module.exports; } });",
    intro: "var module = { exports: {} }; var exports = module.exports;",
  },
};

export default config;
