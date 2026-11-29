import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { isSafeFontFamily } from "../../src/client/appearance.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** The host schema's pattern, read from source so the two guards cannot drift. */
function hostPattern(): RegExp {
  const source = readFileSync(`${ROOT}src/index.ts`, "utf8");
  const line = source.split("\n").find(entry => entry.includes("const FONT_FAMILY_SAFE ="));
  if (line === undefined) throw new Error("FONT_FAMILY_SAFE missing from src/index.ts");
  return eval(line.slice(line.indexOf("=") + 1).trim().replace(/;$/, "")) as RegExp;
}

describe("the font family guard", () => {
  it("accepts every name a user would actually type", () => {
    for (const family of ["Iowan Old Style", "Helvetica Neue", "SF Mono",
      "Helvetica Neue, Helvetica, Arial, sans-serif", "Iowan Old Style, Palatino, Georgia, serif"]) {
      expect(isSafeFontFamily(family), family).toBe(true);
      expect(hostPattern().test(family), family).toBe(true);
    }
  });

  it("refuses the same characters on the host and in the client", () => {
    // Both sides guard the same interpolation into a CSS declaration. A
    // mismatch is how a family reaches the stylesheet through one path only.
    for (const family of ["a;b", "a{b", "a}b", "a<b", "a>b", 'a"b', "a'b", "a|b",
      `a${String.fromCharCode(92)}b`]) {
      expect(isSafeFontFamily(family), family).toBe(false);
      expect(hostPattern().test(family), family).toBe(false);
    }
  });

  it("keeps a bracketed name, which only an unterminated escape would reject", () => {
    for (const family of ["Font [Display]", "A]B"]) {
      expect(isSafeFontFamily(family), family).toBe(true);
      expect(hostPattern().test(family), family).toBe(true);
    }
  });
});
