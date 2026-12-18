import { isAbsolute } from "node:path";
import { parseProcessingIdentity } from "../assets/processing-identity.js";
import type { ProcessingIdentity } from "../assets/processing-identity.js";
import { WorkerRuntimeError } from "./worker-errors.js";

export interface ProcessingLaunch {
  readonly identity: ProcessingIdentity;
  readonly punctuationRoot: string | null;
  /** Apple Speech only: the verified locale the Worker opens its recognizer with. */
  readonly appleSpeechLocale?: string;
}

export function parseProcessingLaunch(input: string): ProcessingLaunch {
  try {
    if (input.length > 8_192) throw new TypeError("Processing launch is too large");
    const value: unknown = JSON.parse(input);
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError();
    const fields = value as Record<string, unknown>;
    const hasLocale = Object.hasOwn(fields, "appleSpeechLocale");
    if (Object.keys(fields).length !== (hasLocale ? 3 : 2) || !Object.hasOwn(fields, "identity") ||
      !Object.hasOwn(fields, "punctuationRoot")) throw new TypeError();
    const identity = parseProcessingIdentity(fields.identity);
    const root = fields.punctuationRoot;
    // The identity records whether the run loads the punctuation pack at all:
    // base mode and self-punctuating engines carry no punctuation fingerprint
    // and therefore no punctuation root.
    if (identity.punctuationModelFingerprint === null ? root !== null
      : typeof root !== "string" || root.length > 4_096 || !isAbsolute(root)) throw new TypeError();
    const locale = fields.appleSpeechLocale;
    // Apple's identity hashes the locale, so the Worker needs the literal value
    // to open its recognizer; manifest-pack engines never carry one.
    if (identity.engine === "apple") {
      if (typeof locale !== "string" || locale.length === 0 || locale.length > 64) throw new TypeError();
    } else if (hasLocale) throw new TypeError();
    return Object.freeze({
      identity,
      punctuationRoot: root as string | null,
      ...(typeof locale === "string" ? { appleSpeechLocale: locale } : {}),
    });
  } catch {
    throw new WorkerRuntimeError("INVALID_REQUEST", "Worker processing launch is invalid");
  }
}
