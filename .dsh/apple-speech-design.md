# Apple Speech engine — design (re-validated 2026-12-18)

Status: **proposed, awaiting sign-off**. No source changes have been made.
Basis: this worktree's `main` (package `0.1.6`) and `fork/release/desktop` at
`v0.3.0-fork.1`. The earlier design notes lived in a worktree that has since
been removed; the feasibility evidence below is what survived and what still
holds against the current code. `.dsh/` is excluded via `.git/info/exclude`;
the existing `.dsh/import-design.md` and `.dsh/reprompted-feature.md` are
force-tracked, so these new notes need `git add -f` if they should be kept.

## 1. Verdict

Proceed. The only on-device, OS-managed, no-model-download path on this Mac
(arm64, macOS 27.2.1 / Darwin 27.2.0) that fits the plugin's constraints is
Apple's `SpeechAnalyzer` + `SpeechTranscriber` from the macOS 26 SDK
(`FoundationModels` has no speech-input API; SFSpeechRecognizer needs TCC and
is not what was probed). It fits as a **third `AsrEngine` named `apple`**:
model work stays in the ASR/recording Workers, the DSH host keeps the
external-process and settings boundary, and none of the existing Paraformer /
Parakeet identities or caches may change.

Earlier feasibility evidence (standalone Swift CLI probe on this Mac):

| Question | Evidence |
| --- | --- |
| Supported / installed locales | 45 supported; 9 English locales already installed (`en_US` etc.) |
| Asset installation | `AssetInventory.assetInstallationRequest(supporting:)` worked with no TCC prompt |
| Audio format | 16 kHz mono Int16 → float buffer transcribed; `SpeechTranscriber` accepts the 16 kHz worker stream |
| Latency | ~73 ms per chunk average; `first volatile 0 ms`, final result ~300 ms after end of input |
| Reserved locales | at most 5 per process; Apple assets stay OS-managed, not shipped or downloaded by the plugin |

Everything below is the binding contract for the implementation.

## 2. What the current code demands

Facts that constrain the design (verified in this worktree):

- `src/assets/processing-identity.ts` computes Paraformer/Parakeet identity from
  the bundled manifest: `engineFingerprint = sha256(JSON.stringify({manifestFingerprint,
  ...fields}))`, `punctuationModelFingerprint = null` for base mode or Parakeet.
  **`manifest.json` / `supply-chain.json` must not gain an Apple entry**:
  adding one changes `manifestFingerprint` and the model-set fingerprints,
  which would orphan downloaded packs and change every existing engine
  identity. Apple artifacts are tracked in a separate pinned inventory.
- Engine checks are binary ternaries across many files
  (`src/asr/recognition.ts`, `src/worker/asr-runtime.ts`,
  `src/recording/worker-runtime.ts`, `src/assets/runtime-mode.ts`,
  `src/assets/processing-identity.ts`, `src/assets/model-settings.ts`,
  `src/client/RecognizerSelect.tsx`, `src/client/model-settings-client.ts`,
  `src/recording/host-rpc.ts`, `src/index.ts` schema). `"parakeet"` branches
  currently fall through to Paraformer for any new value; Apple must never hit
  those fall-throughs. Introduce one capability table first.
- `src/worker/asr-runtime.ts` always requests `fbank-native`; recording
  additionally needs `fbank-native`, `vad-model`, `speaker-embedding-model` and
  `hcluster-native`. Parakeet wraps `sessionBoundRecognizer` with
  `createParakeetSessionRecycler`; that must be Parakeet-only.
- Self-punctuation path: when a draft carries `punctuation`, the pipeline skips
  the separate punctuator (`assertSelfPunctuation`: `list[0] === "_"`, one id per
  token, ids index the list). Any non-`_` mark is appended to the token and
  sets `breakAfter`. The table is per-chunk, so Apple punctuation (including
  full-width CJK marks and multi-character marks) can be carried as its own
  entries. `src/asr/parakeet/text.ts` is the template for the text adapter
  (`MAX_TOKENS 20_000`, token/timestamp/timing invariants).
- Processing identity rows are persisted on meetings, so `parseProcessingIdentity`
  must keep accepting old five-key rows as `paraformer`; Apple rows are additive.
- Release artifacts are rebuilt and pinned by hash for the qualified toolchain
  (Node 24.22.3, pnpm 10.33.2, Xcode 27.3 build 27C47 / SDK 27.3, Swift 6.4.4,
  Apple clang 21.0.0). On 2026-12-18 the user designated the macOS 27 SDK,
  replacing the former Xcode 26.0.1 / SDK 26.0 policy; the deployment target
  stays macOS 26.0 so macOS 26 users can still run the addon.
  `build:closed-pilot` → `materialize-closed-pilot-natives.mjs` →
  `build-recording-helper.mjs` → `verify-closed-pilot-pack.mjs`;
  `assemble-release-artifacts.mjs` carries a fixed payload allowlist; the
  recording helper is carried unchanged from the previous release, so
  rebuilding it (and its TCC prompts) is out of scope.
- Dev machine: default `node` is 26.15 and `pnpm` 12.29, and `xcode-select`
  points at the Command Line Tools. T0 provisions Node 24.22.3 + pnpm 10.33.2
  under the main checkout's `.agents/tooling`, and Swift builds run with
  `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer` (Xcode 27.3
  build 27C47, SDK 27.3). CI (`fork-release.yml`) uses the GitHub `xcode-27`
  runner (macOS 27.0.1) and selects the same Xcode 27.3 / SDK 27.3 build, so
  local and CI artifacts come from the same qualified toolchain. Pinned
  hashes are recorded from a clean qualified CI run and reproduced locally
  (gate R7).

## 3. Architecture

```
DSH host (Node)                           Worker process (no network, no SQLite)
  ├─ settings: asr_engine, apple_speech_locale       – owns ASR / recording model work
  ├─ locale service ── DSH Subprocess ──▶ dsh-asr-apple-locale (Swift CLI)   ├─ loads apple-speech.node (Swift+ObjC++ N-API)
  │      locale inventory / asset installation         └─ SpeechAnalyzer + SpeechTranscriber (OS-managed)
  ├─ runtime descriptor (OS build, addon sha256, locale)
  ├─ processing identity  ──► worker config / meeting row
  └─ settings RPC / UI   (no inference on the host)
```

### 3.1 Engine capability table (introduced first)

New `src/assets/engine-capabilities.ts` is the single source of truth. Every
existing ternary listed above is replaced by a lookup over the engine id.

| Field | paraformer | parakeet | apple |
| --- | --- | --- | --- |
| `selfPunctuating` | no | yes | yes |
| `bundledRecognitionPack` | `base` | `parakeet` | `null` |
| `needsSharedFbankForRecognition` | yes | no | no |
| `needsPunctuationPack(mode)` | enhanced only | never | never |
| `sessionRecycler` | none | Parakeet | none (addon owns lifecycle) |
| `assetSource` | manifest pack | manifest pack | OS-managed; pinned native inventory |

After the table exists, `AsrEngine ∈ {"paraformer","parakeet","apple"}` and
`parseProcessingIdentity`, `usesAsset`, `recognitionAssetIds`,
`punctuationAssetIds`, `asrAssetIds`, `recordingAssetIds`, model-settings readiness and both client validators all
read the table. Golden tests freeze Paraformer/Parakeet identity hashes before
the table lands.

### 3.2 Native addon `apple-speech.node`

New `native/apple-speech/` (Swift + Objective-C++ N-API), built by
`scripts/build-apple-speech.mjs`. Export surface:

```ts
AppleSpeech.describe(): { apiVersion: number; osVersion: string; osBuild: string }
new AppleSpeech.Recognizer(locale: string)   // one locale per recognizer
await recognizer.open()                      // reserves asset for `locale`
await recognizer.transcribe(samples: Float32Array /* 16 kHz mono */, options?: { language?: string })
   // → { text, runs: [{ text, startMs, endMs }], confidence?: number }
await recognizer.close()
```

- Samples are 16 kHz mono float from the worker chunker (the probe converted
  from Int16 to float; the addon accepts float directly). No resampling in
  the addon in v1.
- `runs` are attributed runs of the final result with audio time ranges; the
  TypeScript adapter (3.4) does word/punctuation/timing shaping so it is unit
  testable without the OS.
- Rejections are `Error`s whose codes the adapter maps to worker errors:
  `APPLE_SPEECH_UNSUPPORTED_OS`, `APPLE_SPEECH_LOCALE_UNAVAILABLE`,
  `APPLE_SPEECH_TIMEOUT`, `APPLE_SPEECH_FAILED`. No worker protocol change.
- Async `transcribe` runs on a libuv worker thread; the JS thread is not
  blocked. The addon owns one serial actor per recognizer and the analyzer
  lifecycle; if repeated chunks show RSS growth the addon recreates the
  analyzer internally so the TS recycler stays Parakeet-only.
- The addon must not prompt for Screen Recording, Microphone or any TCC
  permission, must not use the network, and must work inside the existing
  ASR/recording worker processes.

### 3.3 Locale administration CLI `dsh-asr-apple-locale`

A small Swift executable built alongside the addon, run **only by the host**
through DSH Subprocess (never by a Worker, never via a shell string):

```
dsh-asr-apple-locale locales --json
  → { osVersion, osBuild, supported: [localeId…], installed: [localeId…] }
dsh-asr-apple-locale install <locale> --json
  → progress/result events on stdout; non-zero exit on failure
```

`src/apple-speech/locale-service.ts` owns invocation, timeout, strict JSON
parsing, a single in-flight installation per host, and maps failures to RPC
errors. New RPCs on the existing recording-contract channel:
`apple-speech/locales` (status) and `apple-speech/install` (locale). The UI
shows only OS-reported locales and never calls Apple APIs itself.

Qualified locale scope for v1 (see sign-off D2): a small allowlist in the
capability/config layer. The default proposal is `en_US` and `zh_CN`; only
allowlisted locales are selectable, installed status still comes from the OS.
Adding a locale later is a data/test change, not an architecture change.

### 3.4 Text adapter `src/asr/apple/text.ts`

Input: `runs` from the addon. Output: a `FunAsrChunkDraft`-compatible object
(`tokens`, `timestampsMs`, `punctuation: { ids, list }`, `puncInput`,
`rawText`, `tokenCount`, timings/feature-frame fields the pipeline requires).
Rules:

- Token = word-like unit with a time range; standalone punctuation runs and
  punctuation attached to a word are folded onto the preceding token; a
  multiple mark such as `?!` or `……` becomes one table entry (entries are
  appended verbatim). Leading punctuation with no preceding token is kept as
  its own token only if the pipeline invariants allow it; otherwise it is
  attached to the first token. Empty / whitespace-only results produce a
  confirmed zero-token result, never a crash.
- Per-chunk punctuation table starts with `_`; ids index it; every token has
  exactly one id; `tokens.length === timestampsMs.length`.
- A chunk is rejected with a typed error if invariants cannot be satisfied
  (rather than emitting a malformed draft). Token cap `MAX_TOKENS 20_000`.
- No model files are read: the adapter and recognizer ignore `fbankPath` and
  there is no punctuation pack.

### 3.5 Processing identity for Apple

New `createAppleProcessingIdentity(runtime, mode, locale)`:

```
baseModelFingerprint        = sha256("apple-speech-model-v1\0" + locale)
punctuationModelFingerprint = null
compatibilityFingerprint    = sha256("apple-speech-compat-v1\0" + osVersion + "\0" + osBuild)
engineFingerprint           = sha256("apple-speech-engine-v1\0" + canonicalJson(
                               { mode, locale, osVersion, osBuild, addonSha256 }))
```

- The identity is built only when the host has resolved the runtime
  descriptor: OS version/build and locale inventory from the locale CLI, addon
  sha256 from the packaged file. Nothing from `manifest.json` enters it, and
  the manifest fingerprint does not change.
- Any OS build change, addon rebuild, locale change or mode change yields a
  new `engineFingerprint` → new final cache and model-process key. Switching
  back reuses the prior cache where it still exists.
- `mode` stays part of identity and the `base` / `enhanced` preference remains
  valid; for Apple both modes produce the same self-punctuated output. The
  identity is never silently rewritten.
- `parseProcessingIdentity` gains only the additive Apple case (engine
  `"apple"`, `punctuationModelFingerprint === null`, three 64-hex hashes).
  Existing Paraformer/Parakeet cases and legacy rows are untouched; golden
  vectors for both old engines are asserted before and after.

### 3.6 Runtime wiring

- `src/asr/apple/recognizer.ts` implements `FunAsrRecognizer` by loading the
  addon, calling `open()`, `transcribe(samples)` → `appleChunkDraft`, `close()`;
  maps addon errors to existing worker failure codes.
- `src/asr/recognition.ts` gets an `apple` branch; `loadRecognitionEngine`
  returns it with no punctuator loader and no session-recycler loader.
- `worker/asr-runtime.ts`: `asrAssetIds("apple", mode)` = VAD model + Apple
  addon only (no `fbank-native`, no punctuation pack); paths pass the addon
  path; no separate punctuation loader; no Parakeet recycler.
- `recording/worker-runtime.ts`: VAD + shared fbank (needed by the speaker
  embedding) + speaker embedding + hcluster + Apple addon; no punctuation
  pack; no Parakeet recycler. `recordingAssetIds` and the path loader read
  the capability table.
- `src/index.ts`: schema adds `"apple"` to `asr_engine` and a volatile
  `apple_speech_locale`; `selectedEngine` validation; `resolveProcessingAssets`
  resolves Apple without a model root or manifest verification and produces
  the Apple identity; wires the locale service/RPCs when the host loads.
- `model-settings.ts` readiness for Apple = runtime descriptor resolvable +
  addon present and matching the pinned inventory + selected locale installed
  + OS ≥ 26. `runtime-assets-doctor.ts` may report an `apple` check outside
  `manifest.json` groups; no model-pack download is ever offered.
- Client: `asr_engine` schema/validation, `RecognizerSelect` lists "Apple
  Speech" (capability-gated), a new Apple Speech settings section shows
  installed locales, the selected locale, download buttons for missing
  allowlisted locales, progress and failures. Browser code never reaches
  native APIs; everything goes through RPCs.

### 3.7 Packaging and release

- New files `scripts/build-apple-speech.mjs` (builds addon + CLI with the
  selected Swift toolchain; uses `DEVELOPER_DIR` when set, otherwise
  `/Applications/Xcode.app`; release uses the qualified Xcode 27.3 build),
  `scripts/release/apple-speech-inventory.mjs` (or
  equivalent) and the pinned descriptor `src/assets/apple-speech.json`
  (schemaVersion 1) containing `apiVersion`, `minimumMacOS` (`"26.0"`), and
  `addon` / `localeCli` objects each with `path`
  (`dist/native/darwin-arm64/apple-speech.node` and
  `dist/native/darwin-arm64/dsh-asr-apple-locale`), `sha256` and `bytes`.
  This descriptor is read by the plugin; it is **not** part of
  `manifest.json` or `supply-chain.json`.
- `build:closed-pilot` gains the Apple build before helper build/pack verify;
  `materialize-closed-pilot-natives.mjs` and `verify-closed-pilot-pack.mjs`
  include the addon and CLI; `assemble-release-artifacts.mjs` payload gains
  both. Executable mode is required for the CLI; addon is a loadable `.node`.
- Release qualification: a CI build on the qualified runner emits artifact
  hashes (artifact/JSON), those hashes are recorded once in
  `src/assets/apple-speech.json`, and every later qualified build is verified
  against them (two clean builds compared to catch nondeterminism). If Swift
  output is not byte-reproducible under the qualified toolchain, stop and
  report before choosing a different artifact policy.
- Release version: `v0.4.0-fork.1` (tag drives the artifact version;
  `package.json` stays untouched as in earlier releases).
- The recording helper is not rebuilt; it is carried from the previous
  release, so no new Screen Recording / Microphone permission prompt is
  expected. The Apple addon/CLI must stay TCC-free (verified in the gate).
- No new npm dependencies. Swift/ObjC++ sources live in the repo; only Apple
  system frameworks are linked. Docs to update: README (engine list and
  requirements), `docs/model-assets.md` (OS-managed assets, Apple runtime
  identity, no download), `docs/development.md` (capability table, addon
  build, worker boundary), release/pack notes as needed.

## 4. Corrected assumptions from the earlier design

1. The probe was a standalone Swift CLI; the plugin runs inference in Node
   workers. A N-API addon is the boundary; the CLI is only the host's locale
   administrator.
2. Apple Speech is not a model pack. It must stay outside the manifest and
   supply-chain fingerprints, or every existing engine identity and downloaded
   pack would be invalidated.
3. The worker delivers 16 kHz Float32 samples; the addon takes Float32 (the
   probe already converted Int16 buffers).
4. Punctuation is free text, not Paraformer/Parakeet token punctuation; the
   adapter carries Apple's own per-chunk marks table, and multi-mark
   fidelity may lose information where the one-break-per-token pipeline is
   fixed.
5. Locale coverage is not "all 45" by default. 45 are supported, 9 English
   installed; v1 exposes a qualified allowlist (proposal: en_US + zh_CN).
6. Toolchain: Node 24.22.3 + pnpm 10.33.2 and Xcode 27.3 (27C47) / SDK 27.3
   (macOS 27 SDK) are the qualified toolchain for local integration evidence
   and CI (GitHub `xcode-27` runner, Xcode 27.3). The deployment target
   remains macOS 26.0. Release artifacts are pinned from a clean qualified CI
   run.

## 5. Risks and gates

| # | Risk | Gate / owner | Stop condition |
| --- | --- | --- | --- |
| R1 | `SpeechAnalyzer`/`SpeechTranscriber` cannot run inside a DSH-style Node worker child (sandbox, bundle, lifecycle) | Agent A (native), first | Probe from a forked Node 24 process inside the worker-style launch fails; do not proceed, report |
| R2 | Addon leaves TCC prompts or requests network | Agent A + QA | Any permission prompt or network use; stop |
| R3 | Per-chunk analyzer leaks memory over long sessions | Agent A (RSS soak), QA | RSS grows without bound; addon-side analyzer recreation required before merge |
| R4 | Tokenization/punctuation invariants fail for CJK or no-space languages | Agent C (adapter tests) + QA with TTS fixtures | Any locale outside allowlist must not be selectable; if en_US/zh_CN fail, narrow allowlist or pause |
| R5 | Engine ternaries cause apple to silently use Paraformer paths / change old identities | Lead/QA golden tests | Any changed old hash or apple hitting Paraformer/Parakeet path; fix before merge |
| R6 | Adding manifest entries changes fingerprints | Agent B/Lead review | `manifest.json` or `supply-chain.json` modified → design violation |
| R7 | Swift artifact hashes not reproducible on qualified CI | Agent E | Hashes differ across clean qualified builds → stop and report |
| R8 | Enabling/installing locales needs permissions or UI cannot be driven through RPC | Agent D | Host-side install fails without UI/TCC → report |
| R9 | Quality/latency regression on meeting-length audio vs Paraformer/Parakeet | QA with synthetic fixtures | Only report; v1 ships as a selectable engine, old engines remain default |
| R10 | Release automation ordering (CI builds and pushes release/desktop after tag) | Agent E/Lead | Verified payload/SUMS mismatch → do not touch profile |

## 6. Non-goals for v1

- No cloud/remote ASR, no FoundationModels text post-processing, no automatic
  locale detection or multilingual switching mid-meeting (one configured
  locale per run).
- No speaker diarization changes, no chunking/VAD changes, no recording
  helper rebuild, no new npm dependencies.
- No change to stored meeting data for old engines; no re-processing of
  historical meetings.
- No language-quality guarantee beyond the qualified allowlist.

## 7. Sign-off decisions (proposed defaults in bold)

- **D1 Engine scope.** Add `apple` as a third self-punctuating engine; all
  existing engines and their identities unchanged. **AppleSpeechTranscriber
  (on-device, OS-managed) only.**
- **D2 Qualified locales.** **v1 allowlist = `en_US` + `zh_CN`**, with the
  settings UI listing only allowlisted locales and their OS install state.
  If you need other locales in the first release, name them and they are
  added to the allowlist/tests; they must pass the adapter evidence.
- **D3 Version.** **Tag `v0.4.0-fork.1`** on main; tag push builds and
  publishes the release artifacts.
- **D4 Punctuation semantics.** Apple is self-punctuating in both modes. The
  `base`/`enhanced` preference is still stored and enters the identity, but
  output is identical for Apple. No pipeline change.
- **D5 Toolchain (amended 2026-12-18).** Node 24.22.3 + pnpm 10.33.2 and
  Xcode 27.3 (27C47) / SDK 27.3 on both local and the CI `xcode-27` runner;
  deployment target macOS 26.0. This replaces the former Xcode 26.0.1 /
  SDK 26.0 policy at the user's direction. No new dependencies.
- **D6 Permissions.** Recording helper unchanged → no new Screen Recording /
  Microphone prompt. Apple addon/CLI must be TCC-free. If the qualified
  toolchain cannot deliver that, stop.
- **D7 Profile.** The user's desktop profile is touched only after the
  release exists and you approve the version switch/reinstall.
