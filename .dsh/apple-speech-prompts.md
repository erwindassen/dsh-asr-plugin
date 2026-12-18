# Apple Speech engine — reprompter handoff prompts

Created with the Reprompter skill (spec-XML lane, feature scope) from the raw
request "design and plan the Apple Speech engine feature, taking sub-agents
into account, and run it locally". The raw request was re-scored against the
six reprompter dimensions and rewritten into one self-contained spec per
sub-agent so non-interactive subagents get the same context and acceptance
criteria.

How to use: after sign-off and T0, launch each agent with `subagent` (fresh
context, shared working directory) and paste the matching prompt verbatim.
Each prompt points to the two binding docs that T0 commits into the worktree:
`.dsh/apple-speech-design.md` and `.dsh/apple-speech-plan.md`. Prompts are
XML-escaped; do not add unescaped `<` or `&` inside text. The orchestrator
(Lead) model is inherited; no provider/model overrides.

## Quality scorecard (design-time self-assessment)

| Prompt | Clarity | Specificity | Structure | Constraints | Verifiability | Decomposition | Avg |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A native-speech | 9 | 9 | 10 | 9 | 9 | 9 | 9.2 |
| B engine-core | 9 | 9 | 10 | 9 | 9 | 9 | 9.2 |
| C worker-runtime | 9 | 9 | 10 | 9 | 9 | 9 | 9.2 |
| D locale-ux | 9 | 8 | 10 | 9 | 8 | 9 | 8.8 |
| E release-engineering | 9 | 9 | 10 | 9 | 9 | 9 | 9.2 |
| F qa-verifier | 9 | 9 | 10 | 9 | 9 | 10 | 9.3 |

Dimension notes: the raw request scored 3/2/1/2/1/2. The scores above are
predictions, not test results; F's report is the empirical check, and any
agent that returns fewer than 8 on a criterion gets a tightened prompt before
retry. `verification_method="manual"` only appears where sign-off or a real
GUI observation is inherently human.

---

## Agent A — `native-speech`

```xml
<spec version="1.0">
<role>Native Apple Speech addon engineer: Swift, Objective-C++, Node-API, macOS frameworks.</role>
<context>
Repository: /Users/erwindassen/Projects/dsh-asr-plugin/.agents/worktrees/apple-speech (branch apple-speech).
Read first: AGENTS.md, docs/development.md, docs/model-assets.md, .dsh/apple-speech-design.md (sections 1, 3.2, 3.3, 3.7, 5 gates R1-R3) and .dsh/apple-speech-plan.md.
Dev Mac: arm64, macOS 27.2.1 (Darwin 27.2.0), Xcode 27.3 (27C47) / SDK 27.3 installed at /Applications/Xcode.app; `xcode-select` points at the Command Line Tools, so set DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer. The user designated the macOS 27 SDK as the qualified toolchain on 2026-12-18, replacing Xcode 26.0.1 / SDK 26.0; CI uses the GitHub `xcode-27` runner (macOS 27.0.1) with the same Xcode 27.3 / SDK 27.3. Build with Node 24.22.3 + pnpm 10.33.2 by prefixing PATH with /Users/erwindassen/Projects/dsh-asr-plugin/.agents/tooling/node-v24.22.3-darwin-arm64/bin and the worktree-local .agents/tooling/bin. Deployment target stays macOS 26.0. Do not record pinned hashes yourself; Agent E records them from a clean qualified CI run.
Feasibility already probed: SpeechAnalyzer + SpeechTranscriber (macOS 26 SDK; FoundationModels has no speech-input API), 45 supported locales, 9 English installed, AssetInventory.assetInstallationRequest works without TCC, 16 kHz mono audio transcribed, about 73 ms per chunk, final result about 300 ms after end of input, at most 5 reserved locales per process. The probe was a standalone Swift CLI; your job moves inference into a Node-API addon loaded by the plugin's ASR/recording worker processes.
The plugin keeps Workers free of network and SQLite; the addon must do the same. Product child processes on the host use DSH Subprocess; that is the plugin's concern, not yours.
</context>
<task>
Create native/apple-speech/ (Swift sources plus an Objective-C++ Node-API bridge), scripts/build-apple-speech.mjs, and tests/integration/apple-speech-native.spec.ts implementing the contract in design section 3.2 and 3.3. First run the risk gate from a forked Node 24 child process with piped stdio (worker-like) and report PASS/FAIL with evidence before finishing the full implementation. Build the locale admin CLI dsh-asr-apple-locale alongside the addon. Produce real transcription evidence for en_US and zh_CN using synthetic TTS fixtures. Stop and report if the gate fails.
</task>
<motivation>
Apple Speech is the only on-device, OS-managed engine for this plugin without model downloads or cloud calls. If SpeechAnalyzer cannot run inside a DSH-style worker child, the whole architecture is wrong; the probe gate exists so nobody builds on an untested assumption.
</motivation>
<requirements>
1. Gate probe first: a minimal addon loaded via require() from a forked Node 24.22.3 child process (stdio pipes like the worker launcher) opens a recognizer, transcribes short synthetic speech and exits cleanly. Record the exact commands and output in your final report. If it fails, STOP without starting the rest.
2. Layout under native/apple-speech/: Swift implementation, Objective-C++ N-API bridge, headers, and a build entry. Addon exports: AppleSpeech.describe() returning {apiVersion, osVersion, osBuild}; AppleSpeech.Recognizer class with constructor(locale), await open(), await transcribe(samples: Float32Array, options?), await close(). transcribe returns {text, runs: [{text, startMs, endMs}], confidence?}. Runs are attributed runs of the final recognition result with audio time ranges; TypeScript does token shaping.
3. Input is 16 kHz mono Float32 given as Float32Array. transcribe runs asynchronously on a libuv worker thread so Node's event loop is not blocked. Calls per recognizer are serialized; close() is idempotent; one locale is reserved per recognizer at open and released at close; never reserve more than one locale per handle; no per-chunk re-reservation.
4. Error rejections carry codes APPLE_SPEECH_UNSUPPORTED_OS, APPLE_SPEECH_LOCALE_UNAVAILABLE, APPLE_SPEECH_TIMEOUT, APPLE_SPEECH_FAILED. Never abort or exit the host process. No worker protocol change.
5. If repeated chunk transcription grows RSS without bound, recreate the underlying analyzer inside the addon (TS must stay free of Apple-specific recyclers); measure RSS before, during and after 1000 short chunks and report the numbers.
6. Addon must not prompt for Screen Recording, Microphone or any TCC permission and must not use the network. Verify by running with fresh process state and checking for prompts/dialogs.
7. Locale CLI dsh-asr-apple-locale: `locales --json` prints {osVersion, osBuild, supported: [ids], installed: [ids]}; `install &lt;locale&gt; --json` prints progress/result JSON lines and exits non-zero on failure. Only AssetInventory / asset-installation APIs (no transcription). CLI arguments are validated, no shell involvement.
8. scripts/build-apple-speech.mjs: builds both artifacts into dist/native/darwin-arm64/ by default (apple-speech.node, dsh-asr-apple-locale); accepts --out &lt;dir&gt; and --report &lt;file&gt; writing JSON {apiVersion, minimumMacOS, addon:{path,sha256,bytes}, localeCli:{path,sha256,bytes}}; must use the qualified installed Xcode 27.3 / SDK 27.3 (respect DEVELOPER_DIR, default /Applications/Xcode.app/Contents/Developer) and must not depend on network or package downloads. Compile with a macOS 26.0 deployment target and availability guards; no APIs newer than macOS 26 without fallback. Do not pin hashes yourself.
9. tests/integration/apple-speech-native.spec.ts gated by an env flag so ordinary CI skips it when no Apple Speech runtime is available; covers API presence, locale CLI JSON shape, typed error for an unavailable locale, and a tolerance-based transcription check. Prefer Node's built-in test runner to match the repo.
10. Use synthetic fixtures only: generate speech with macOS `say` in a temp directory, convert/feed it in-process or with afconvert, and remove only the temp files you create. Never use user recordings or the user's DSH profile.
11. Report exact contract deltas from this prompt, including any API or build-script difference, because Agents B and C code against the documented interface.
</requirements>
<constraints>
- Write scope: native/apple-speech/**, scripts/build-apple-speech.mjs, tests/integration/apple-speech-native.spec.ts only. Do not edit src/**, other scripts, package.json, pnpm-lock.yaml, manifest.json, supply-chain.json, workflows, or release branch files.
- No new npm dependencies. Only Apple system frameworks. No recording-helper rebuild. Do not run the plugin or touch ~/.dsh/profiles/desktop.
- English identifiers, filenames and conventional commits (do not commit unless the Lead asks). Clean up only your own temp resources. Report files changed, commands run and evidence.
</constraints>
<output_format>
Markdown: Gate result (PASS/FAIL and evidence), Changed files, Build commands, Verification evidence (fixtures, transcripts, latency, RSS, TCC observation), Contract deltas, Limitations and follow-ups. Keep it factual; no unverified claims.
</output_format>
<success_criteria schema_version="1">
<criterion id="A1" verification_method="rule"><description>The probe gate passes in a forked Node 24 child.</description><rule type="predicate">A Node 24 forked child with piped stdio requires the addon, opens a recognizer and obtains a non-empty transcript for synthetic English speech; output is in the report.</rule></criterion>
<criterion id="A2" verification_method="rule"><description>Contract API exists as specified.</description><rule type="predicate">Addon exposes describe and Recognizer(open/transcribe/close) with documented result shape and error codes; a script exercises them.</rule></criterion>
<criterion id="A3" verification_method="rule"><description>Locale CLI works.</description><rule type="predicate">dsh-asr-apple-locale locales --json and install output parse to the documented shapes; invalid locale exits non-zero.</rule></criterion>
<criterion id="A4" verification_method="rule"><description>No TCC prompt and no network.</description><rule type="predicate">The run observes no permission dialog and the source contains no network APIs.</rule></criterion>
<criterion id="A5" verification_method="rule"><description>Memory is bounded.</description><rule type="predicate">RSS after 1000 repeated chunks shows no unbounded growth; numbers and analyzer-recreation decision are reported.</rule></criterion>
<criterion id="A6" verification_method="rule"><description>Build script is self-contained.</description><rule type="predicate">node scripts/build-apple-speech.mjs produces both artifacts and --report JSON on the dev Mac without network.</rule></criterion>
<criterion id="A7" verification_method="judge_prompt"><description>The report is complete and honest about contract deltas.</description><judge_prompt>Check that the report lists files changed, all commands, real evidence for fixtures, RSS and TCC, and any API deviations from the prompt without overstating them. Score 8 or higher to pass.</judge_prompt></criterion>
</success_criteria>
</spec>
```

---

## Agent B — `engine-core`

```xml
<spec version="1.0">
<role>TypeScript engine-core engineer for a DSH plugin: engine capabilities, processing identity, configuration and readiness.</role>
<context>
Repository: /Users/erwindassen/Projects/dsh-asr-plugin/.agents/worktrees/apple-speech (branch apple-speech).
Read first: AGENTS.md, README.md, CONTEXT.md, docs/development.md, docs/model-assets.md, .dsh/apple-speech-design.md (sections 2, 3.1, 3.5, 3.6, 3.7, 5, 7) and .dsh/apple-speech-plan.md.
Key current facts: src/assets/processing-identity.ts computes Paraformer/Parakeet identities from manifest.json with engineFingerprint = sha256(JSON.stringify({manifestFingerprint, ...fields})); adding an Apple entry to manifest.json or supply-chain.json would change manifestFingerprint and model-set fingerprints, orphaning downloaded packs and all old engine identities. Forbidden. Engine checks are binary ternaries across src/asr/recognition.ts, src/worker/asr-runtime.ts, src/recording/worker-runtime.ts, src/assets/runtime-mode.ts, src/assets/model-settings.ts, src/client/RecognizerSelect.tsx, src/client/model-settings-client.ts, src/recording/host-rpc.ts and src/index.ts schema. src/assets/model-pack.ts has modelPackFingerprint/modelSetFingerprint. src/assets/processing-identity-types.ts has AsrEngine = "paraformer" | "parakeet" and ASR_ENGINES. parseProcessingIdentity accepts legacy five-key rows as paraformer. ModelSettingsStatus lives in src/assets/model-settings-contract.ts.
The Apple runtime descriptor is src/assets/apple-speech.json (schemaVersion 1, apiVersion, minimumMacOS "26.0", addon and localeCli each with path/sha256/bytes). Agent A builds dist/native/darwin-arm64/apple-speech.node and dist/native/darwin-arm64/dsh-asr-apple-locale and the locale CLI contract: `dsh-asr-apple-locale locales --json` gives {osVersion, osBuild, supported, installed}. Agent E fills the pinned hash values; write code that treats placeholder/absent hashes as not ready and never pretends it is verified.
</context>
<task>
Implement plan task T2: introduce the engine capability table, extend AsrEngine and ASR_ENGINES with "apple", add the Apple processing identity and parser case, the host-side runtime descriptor, settings/config/readiness/doctor and engine selector client support as listed in the design. Do not edit worker runtime files, native code, release scripts or the dedicated Apple settings UI. Freeze old identity hashes with golden tests before changing anything.
</task>
<motivation>
Every engine branch in the current code is a compile-time two-way choice; an unguarded "apple" value would silently fall through to Paraformer asset loading and identity rules. At the same time, persisted processing identities and downloaded model packs must remain byte-stable for existing users. This task makes the additive change safe.
</motivation>
<requirements>
1. Before code changes, compute and record golden identity vectors for Paraformer base/enhanced and Parakeet base/enhanced from the current implementation (unit test fixtures). After your changes the same vectors must pass unchanged. Add tests for legacy row parsing and keep all existing identity tests green.
2. Add src/assets/engine-capabilities.ts as the single source of truth with the fields in design section 3.1 and helpers consumed by other files (selfPunctuating, bundledRecognitionPack, needsSharedFbankForRecognition, needsPunctuationPack(mode), sessionRecycler, assetSource). Replace the engine ternaries in your owned files with table lookups. Export what Agents C and D need; do not edit files outside your write scope, instead list the exact remaining call sites in your report.
3. Extend AsrEngine and ASR_ENGINES with "apple"; validation helpers accept it. parseProcessingIdentity keeps legacy behavior and adds the additive Apple case: engine "apple", punctuationModelFingerprint null, three valid 64-hex fingerprints, mode base or enhanced.
4. Add src/apple-speech/qualified-locales.ts exporting APPLE_SPEECH_QUALIFIED_LOCALES = ["en_US", "zh_CN"] (default proposal; keep it a data constant) and a validation helper.
5. Add createAppleProcessingIdentity(runtime, mode, locale) exactly as in design section 3.5: baseModelFingerprint = sha256("apple-speech-model-v1\\0" + locale); punctuationModelFingerprint = null; compatibilityFingerprint = sha256("apple-speech-compat-v1\\0" + osVersion + "\\0" + osBuild); engineFingerprint = sha256("apple-speech-engine-v1\\0" + canonicalJson({mode, locale, osVersion, osBuild, addonSha256})). No manifest input. Unit-test that changing any of mode, locale, osBuild, addonSha256 changes engineFingerprint as expected.
6. Add src/apple-speech/runtime-descriptor.ts (host-only): read src/assets/apple-speech.json following the existing asset-location pattern for manifest.json (build copies assets; check how src/assets files are resolved and reused); hash the addon file; invoke the locale CLI through the same DSH Subprocess facility the host already uses for external processes (inspect how the recording helper is launched; never node:child_process if DSH Subprocess is the project rule) and parse `locales --json`. Cache per host with a refresh option. On missing/unbuilt addon, bad inventory, CLI failure, unsupported OS (version below 26.0) return an unavailable status with a reason instead of throwing during ordinary settings reads. Export a low-level runAppleLocaleCli(args) for Agent D's locale service, plus a probe function returning {available, reason?, osVersion, osBuild, supported, installed}.
7. src/index.ts: add "apple" to asr_engine schema and add volatile apple_speech_locale (string, no default); validate locale against qualified allowlist and installed status before processing; selectedReady logic for apple requires addon present and matching pinned hash, OS 26 or later, locale allowlisted and installed. resolveProcessingAssets for apple must not require a model root, use manifest verification or write model packs; it returns the Apple identity built from the probe runtime. Wire the host-side runtime probe only as far as needed for settings/identity; Agent D owns RPC handlers and the UI. Keep existing engine paths byte-identical in behavior.
8. src/assets/model-settings.ts and contract: readiness for apple as above; model-settings status remains backward compatible for the client (additive optional fields only). src/assets/runtime-assets-doctor.ts must never ask the manifest doctor to verify an Apple asset; add an Apple diagnosis outside manifest groups if useful. Do not modify manifest.json or supply-chain.json.
9. src/client/RecognizerSelect.tsx: offer three engines including an "Apple Speech" option (plain label now; Agent D owns locale strings and may replace it with translate). src/client/model-settings-client.ts and src/recording/host-rpc.ts (engine validation only): accept apple; preserve fallback engineOf legacy behavior for unrecognized/old values.
10. Tests: capability table/routing matrix, identity golden vectors, Apple identity vectors, parser cases, settings readiness (available, addon missing, old OS, locale not allowlisted, locale not installed), resolveProcessingAssets apple not touching a model root. Run the smallest relevant tests, then `pnpm run check` and `git diff --check` once the build is generated (per AGENTS.md run pnpm run build once before the first check).
</requirements>
<constraints>
- Write scope: src/assets/engine-capabilities.ts, src/assets/processing-identity*.ts, src/assets/runtime-mode.ts, src/assets/model-settings*.ts, src/assets/runtime-assets-doctor.ts, src/apple-speech/runtime-descriptor.ts, src/apple-speech/qualified-locales.ts, src/index.ts, src/recording/host-rpc.ts (engine validation only), src/client/RecognizerSelect.tsx, src/client/model-settings-client.ts, and related unit tests. Do not edit worker runtime files, src/asr/recognition.ts, native/**, scripts/**, release artifacts, workflows, the dedicated Apple settings UI, or package manifests/dependencies.
- Never modify manifest.json, supply-chain.json, or the algorithmic inputs of existing engine identities. No new npm dependencies. Do not touch the user's DSH profile or running DSH. Work on Node 24.22.3 with pnpm 10.33.2 (the Lead sets this up; if your shell does not see them, report rather than using Node 26).
- src/index.ts is a hot shared file: make only the T2 changes there, list exact hunks in your report, and leave the worktree runnable.
</constraints>
<output_format>
Markdown: Summary, Changed files with purpose, Remaining call sites outside scope (file + function), Golden vectors (before/after), Tests and commands with results, Risks or open questions.
</output_format>
<success_criteria schema_version="1">
<criterion id="B1" verification_method="rule"><description>Old identities are frozen.</description><rule type="predicate">Golden test for Paraformer base/enhanced and Parakeet base/enhanced passes unchanged before and after the change.</rule></criterion>
<criterion id="B2" verification_method="rule"><description>Capability table exists and is used.</description><rule type="predicate">src/assets/engine-capabilities.ts defines the matrix; owned engine ternaries are replaced; a routing matrix test passes.</rule></criterion>
<criterion id="B3" verification_method="rule"><description>Apple identity is implemented and tested.</description><rule type="predicate">createAppleProcessingIdentity matches the documented domain-separated formulas; tests show each input changes the fingerprint; parser accepts additive rows and legacy rows.</rule></criterion>
<criterion id="B4" verification_method="rule"><description>Manifest and supply-chain are untouched.</description><rule type="predicate">git diff shows no change to src/assets/manifest.json or src/assets/supply-chain.json.</rule></criterion>
<criterion id="B5" verification_method="rule"><description>Settings never claim Apple is ready when it is not.</description><rule type="predicate">Tests cover addon missing/hash mismatch, OS below 26.0, non-allowlisted locale, uninstalled locale; each yields not ready with a reason; apple never requests a model root or pack.</rule></criterion>
<criterion id="B6" verification_method="judge_prompt"><description>Scope and file list are reported accurately.</description><judge_prompt>Verify the report lists every changed file, names remaining call sites for Agents C/D, documents golden vector changes and any deviation from the contract. Score 8 or higher to pass.</judge_prompt></criterion>
</success_criteria>
</spec>
```

---

## Agent C — `worker-runtime`

```xml
<spec version="1.0">
<role>Worker runtime and speech-adapter engineer for a TypeScript DSH plugin (FunASR pipeline, Node workers).</role>
<context>
Repository: /Users/erwindassen/Projects/dsh-asr-plugin/.agents/worktrees/apple-speech (branch apple-speech).
Read first: AGENTS.md, CONTEXT.md, docs/development.md, .dsh/apple-speech-design.md (sections 2, 3.1-3.6, 5, 7) and .dsh/apple-speech-plan.md.
Worker facts: src/worker/asr-runtime.ts asrAssetIds always adds fbank-native plus recognitionAssetIds plus punctuationAssetIds; loadComponents loads VAD, the recognition engine and (only enhanced and not parakeet) punctuation; it wraps in sessionBoundRecognizer with createParakeetSessionRecycler whenever loadRecognizerSession is present. src/recording/worker-runtime.ts recordingAssetIds always includes vad-model, fbank-native, speaker-embedding-model, hcluster-native plus recognitionAssetIds and punctuationAssetIds; fbank is needed for diarization speaker embeddings even with Apple. Both files currently use ternaries that would treat apple as paraformer. FunAsrRecognizer is in src/asr/funasr/pipeline.ts; FunAsrChunkDraft requires tokens, timestampsMs, punctuation optional {ids, list} where list[0] is "_" and ids index list; when punctuation is present the separate punctuator is skipped; any non-"_" mark breaks a sentence. src/asr/parakeet/text.ts is the template for a self-punctuating text adapter (MAX_TOKENS 20000, timing and length invariants). src/asr/recognition.ts has recognitionAssetIds, punctuationAssetIds, loadRecognitionEngine.
Apple addon contract from Agent A: dist/native/darwin-arm64/apple-speech.node exports AppleSpeech.describe() and AppleSpeech.Recognizer(locale) with await open(), await transcribe(samples: Float32Array /* 16 kHz mono */) resolving {text, runs:[{text,startMs,endMs}], confidence?}, and await close(). Errors carry codes APPLE_SPEECH_UNSUPPORTED_OS, APPLE_SPEECH_LOCALE_UNAVAILABLE, APPLE_SPEECH_TIMEOUT, APPLE_SPEECH_FAILED. Agent B (T2) provides engine-capabilities.ts, qualified-locales.ts and the config/locale in the worker config/identity. The addon path must reach the worker through EnginePaths; if the host code that builds EnginePaths is outside your scope, list the exact file and change for the Lead.
</context>
<task>
Implement plan task T3: Apple recognizer and text adapter under src/asr/apple/, recognition loader branch, and ASR/recording worker runtime wiring so Apple is a first-class engine that needs only VAD plus the Apple addon for ASR and keeps diarization assets for recording, with no separate punctuation pack and no Parakeet recycler. Add adapter and worker unit tests, and a gated real-addon soak test.
</task>
<motivation>
The pipeline contract is subtle: a self-punctuating adapter must produce token punctuation that satisfies assertSelfPunctuation and the sentence splitter; a wrong tokenization or ternary fall-through either corrupts transcripts or tries to load Paraformer assets for Apple. This task owns that boundary.
</motivation>
<requirements>
1. src/asr/apple/text.ts: pure function converting native runs {text,startMs,endMs} to the FunAsrChunkDraft text/punctuation shape used by the pipeline (tokens, timestampsMs, punctuation {ids, list}, puncInput, rawText, tokenCount, featureFrames/frontendMs/inferenceMs as required by the current pipeline). Rules from design 3.4: word-like units carry time ranges; standalone or attached punctuation folds onto the preceding token; multi-mark such as "?!" or an ellipsis becomes one table entry appended verbatim; leading punctuation with no preceding token is handled without breaking invariants; empty or whitespace-only input yields a valid zero-token confirmed result; every token has one id, list[0] is "_", tokens.length equals timestampsMs.length, timestamps are monotonic within the chunk; over 20000 tokens or unsatisfiable invariants throw a typed error. Do not import the addon from this file so it stays unit-testable.
2. src/asr/apple/recognizer.ts: load apple-speech.node from the path supplied by EnginePaths (no hard-coded relative path assumptions), create Recognizer(locale), open lazily or at load, transcribe samples via the addon, map native error codes to the plugin's existing worker failure mapping, make close idempotent and ensure the native handle is closed on failure. No network, no SQLite, no shell.
3. src/asr/recognition.ts: extend recognitionAssetIds/punctuationAssetIds/loadRecognitionEngine through the capability table for "apple"; no punctuation loader and no session-recycler loader for Apple; the loaded object keeps the existing LoadedRecognitionEngine shape. Do not change Paraformer/Parakeet behavior.
4. src/worker/asr-runtime.ts: apple asset list is VAD + Apple addon only (no fbank-native, no punctuation pack); loadComponents loads only what Apple needs; no session recycler for Apple. src/recording/worker-runtime.ts: apple keeps vad-model, fbank-native, speaker-embedding-model, hcluster-native and the addon; no punctuation pack; no Parakeet recycler; existing fbank usage for diarization must keep working. Replace the relevant ternaries with capability-table helpers from Agent B.
5. Extend EnginePaths/worker config plumbing additively for the addon path if needed for Apple; list any host-side change outside your scope (exact file and function) for the Lead instead of editing it.
6. Tests: tests/unit/apple-text.spec.ts (table-driven English, Mandarin, attached and standalone punctuation, "?!", ellipsis, empty, overlong, timestamp monotonicity, malformed runs rejected, invariants identical to assertSelfPunctuation expectations); worker runtime tests for Apple asset lists and loading in both ASR and recording modes using a stubbed native module or dependency injection, including no fbank in ASR, fbank present in recording, no punctuation loader, no recycler; a gated integration/soak test that uses the real addon for 1000 chunks if it and a locale are available, skipped otherwise. Keep existing Parakeet/worker tests green.
7. Run the smallest tests, then pnpm run check (after pnpm run build once as AGENTS.md requires) and git diff --check. Do not change worker protocol messages or stored data shapes.
</requirements>
<constraints>
- Write scope: src/asr/apple/**, src/asr/recognition.ts, src/worker/asr-runtime.ts, src/recording/worker-runtime.ts, related tests only. Do not edit native/**, scripts/**, release files, client/**, engine-capabilities/identity files, manifest.json or supply-chain.json. If a host file needs an additive change, report it.
- No new npm dependencies. Workers stay free of network and SQLite. No changes to the processing identity algorithm. No user data or profile access; synthetic fixtures only. English identifiers; follow existing error types and comment density.
</constraints>
<output_format>
Markdown: Summary, Changed files, Any host-side changes needed outside scope (file/function), Adapter rule decisions (punctuation/folding/empty), Tests and commands with results, Soak numbers if run, Risks and limitations.
</output_format>
<success_criteria schema_version="1">
<criterion id="C1" verification_method="rule"><description>Adapter invariants hold.</description><rule type="predicate">Unit tests cover all listed input classes and assert tokens.length equals timestampsMs.length, list[0] equals "_", ids valid, timestamps monotonic, empty result valid, malformed and over-cap input rejected.</rule></criterion>
<criterion id="C2" verification_method="rule"><description>Asset lists are correct.</description><rule type="predicate">Unit tests show ASR apple list has VAD and addon only, recording apple list keeps diarization assets and addon, neither includes punctuation packs or Parakeet recycler.</rule></criterion>
<criterion id="C3" verification_method="rule"><description>No fallthrough.</description><rule type="predicate">Grepping the changed worker/recognition files shows engine decisions go through capability-table helpers; no bare ternary sends apple to Paraformer or Parakeet.</rule></criterion>
<criterion id="C4" verification_method="rule"><description>Repo checks pass.</description><rule type="predicate">Relevant tests, pnpm run check and git diff --check exit 0.</rule></criterion>
<criterion id="C5" verification_method="judge_prompt"><description>Design decisions on tokenization are documented.</description><judge_prompt>Check the report explains how punctuation, CJK text and empty results are handled, names any host-side wiring the Lead must do, and reports real test results. Score 8 or higher to pass.</judge_prompt></criterion>
</success_criteria>
</spec>
```

---

## Agent D — `locale-ux`

```xml
<spec version="1.0">
<role>Full-stack plugin engineer for host RPCs and React client settings: locale administration UX.</role>
<context>
Repository: /Users/erwindassen/Projects/dsh-asr-plugin/.agents/worktrees/apple-speech (branch apple-speech).
Read first: AGENTS.md, CONTEXT.md, docs/development.md, .dsh/apple-speech-design.md (sections 2, 3.3, 3.6, 5, 7), .dsh/apple-speech-plan.md.
Existing patterns: src/recording/rpc-contract.ts and src/recording/host-rpc.ts define the host RPC surface and error mapping; src/index.ts wires handlers and currently hosts settings (see plain-named RPCs such as model settings reads/mutations). src/client/ModelSettingsPage.tsx and src/client/ModelDownloadSettings.tsx are the UI patterns; src/client/model-settings-client.ts is the typed client; src/client/model-settings-locales.ts holds English and Chinese strings with a consistency test; src/client/RecognizerSelect.tsx is the engine selector. Agent B (T2) adds engine "apple", volatile config apple_speech_locale, src/apple-speech/qualified-locales.ts (allowlist en_US, zh_CN), and src/apple-speech/runtime-descriptor.ts exporting a host-only low-level runner for the locale CLI. Agent A (T1) provides dist/native/darwin-arm64/dsh-asr-apple-locale with `locales --json` returning {osVersion, osBuild, supported, installed} and `install &lt;locale&gt; --json` emitting progress/result JSON lines and non-zero exit on failure. Host drives the CLI through DSH Subprocess only; Workers never run it; right click actions, if any, follow the existing client RPC mechanism.
</context>
<task>
Implement plan task T4: the host-only locale service and additive RPCs for Apple Speech locale status and installation, plus an Apple Speech section in Model Settings with allowlisted locale list, installed state, locale selection persisted as apple_speech_locale, install/download action with progress and errors, and disabled states. Add English and Chinese strings. Keep the browser free of native APIs and the RPC surface backward compatible.
</task>
<motivation>
Apple manages locale assets; the plugin must not ship or download model weights itself, yet a user needs to see what is installed and install a missing locale. Centralizing this in the host keeps Workers free of child processes and network, and gives the UI an auditable, testable boundary.
</motivation>
<requirements>
1. src/apple-speech/locale-service.ts: wrap Agent B's runner; status filters supported/installed to the qualified allowlist but reports OS availability distinctly; install(locale) validates the locale against the allowlist and OS supported list, allows only one installation in flight (reject or queue deterministically), forwards progress events, applies a timeout, and returns typed results/errors. No shell strings; pass args as an array; no Worker involvement.
2. Additive RPC methods in src/recording/rpc-contract.ts and handlers in src/recording/host-rpc.ts (plus minimal src/index.ts wiring; coordinate with the Lead if src/index.ts is being touched): apple-speech/locales (status: available, reason?, osVersion?, osBuild?, locales: [{identifier, installed, qualified}]) and apple-speech/install (input locale; progress/result or error). Follow the existing envelope, parse and error conventions; existing methods unchanged. Unsupported OS or missing CLI returns a structured unavailable status, not an exception during settings load.
3. src/client/AppleSpeechSettings.tsx (or equivalent) rendered from ModelSettingsPage: when Apple Speech runtime is available or apple is the selected engine, show allowlisted locales with installed badge and selected locale; choosing a locale persists apple_speech_locale through the existing settings mutation mechanism (fence-aware as the other settings do); missing installed locales get an install action calling the RPC, with pending/progress state, refresh on completion, and visible error text; unsupported OS or missing addon shows a clear disabled explanation. When apple is not the selected engine, keep the section unobtrusive and consistent with existing model settings layout.
4. RecognizerSelect: replace Agent B's plain "Apple Speech" label with the localized key panel.recognizer.apple if not already done. Add all new strings to src/client/model-settings-locales.ts in English and Chinese; follow the existing i18n and consistency tests.
5. Client tests: component logic for available/unavailable states, installed and missing locales, install click RPC payload, pending state, error display, locale selection persistence payload; service unit tests with a stubbed runner for filtering, allowlist validation, single in-flight guard, timeout and failure mapping; RPC contract tests for request validation. Run the relevant tests, then pnpm run check and git diff --check.
6. Client code must never import native modules, spawn processes, read OS locale data directly, or call Apple APIs; all data comes through RPCs. No new npm dependencies.
7. Report any change still needed in src/index.ts or other files outside your write scope with exact locations so the Lead can merge.
</requirements>
<constraints>
- Write scope: src/apple-speech/locale-service.ts and new files under src/apple-speech/**, src/recording/rpc-contract.ts, src/recording/host-rpc.ts (Apple handlers only), src/client/AppleSpeechSettings.tsx, src/client/ModelSettingsPage.tsx, src/client/model-settings-locales.ts, src/client/RecognizerSelect.tsx only if Agent B's plain label needs replacing, related tests, and minimal src/index.ts wiring reported for the Lead. Do not edit native/**, scripts/**, release files, src/assets engine/identity files, worker files, manifest.json or supply-chain.json.
- Do not touch ~/.dsh/profiles/desktop or a running DSH; synthetic fixtures only. Preserve existing RPC compatibility. English identifiers, concise comments, existing style. No new dependencies.
</constraints>
<output_format>
Markdown: Summary, Changed files, RPC contract additions (exact shapes), UI states implemented, Strings added (en/zh), Tests and commands with results, Remaining src/index.ts wiring or other out-of-scope needs, Limitations.
</output_format>
<success_criteria schema_version="1">
<criterion id="D1" verification_method="rule"><description>Locale service enforces boundaries.</description><rule type="predicate">Unit tests show allowlist filtering, rejection of non-qualified or unsupported locales, single in-flight install, timeout and error mapping.</rule></criterion>
<criterion id="D2" verification_method="rule"><description>RPCs are additive and validated.</description><rule type="predicate">Contract tests accept the two new methods and reject malformed input; existing method tests remain green.</rule></criterion>
<criterion id="D3" verification_method="rule"><description>UI covers required states.</description><rule type="predicate">Client tests cover available, unavailable, installed, missing, pending, error, and selection persistence with the expected RPC and settings payloads.</rule></criterion>
<criterion id="D4" verification_method="rule"><description>Bilingual strings exist.</description><rule type="predicate">English and Chinese entries exist for every new key and the locale consistency test passes.</rule></criterion>
<criterion id="D5" verification_method="rule"><description>Checks pass.</description><rule type="predicate">Relevant tests, pnpm run check and git diff --check exit 0.</rule></criterion>
<criterion id="D6" verification_method="judge_prompt"><description>The report is complete and the boundary is respected.</description><judge_prompt>Check the report describes RPC shapes, UI states, exact strings, real test results and any remaining wiring; confirm no client file accesses native APIs or spawns processes. Score 8 or higher to pass.</judge_prompt></criterion>
</success_criteria>
</spec>
```

---

## Agent E — `release-engineering`

```xml
<spec version="1.0">
<role>Release and build-toolchain engineer: reproducible native artifacts, pack inventory, CI workflows and release documentation.</role>
<context>
Repository: /Users/erwindassen/Projects/dsh-asr-plugin/.agents/worktrees/apple-speech (branch apple-speech).
Read first: AGENTS.md (including the "Release branch and desktop install" section), docs/publishing.md, docs/development.md, docs/model-assets.md, .dsh/apple-speech-design.md (sections 2, 3.7, 5 gate R7, 7), .dsh/apple-speech-plan.md, and the current scripts.
Release mechanics: package scripts build:closed-pilot = pnpm run build &amp;&amp; node scripts/materialize-closed-pilot-natives.mjs &amp;&amp; node scripts/build-recording-helper.mjs --public-release &amp;&amp; node scripts/verify-closed-pilot-pack.mjs. scripts/release/closed-pilot-native.mjs has CLOSED_PILOT_NATIVE_ASSETS with exactly REBUILT_FBANK_MANIFEST and HCLUSTER_MANIFEST; closed-pilot-pack.mjs has CLOSED_PILOT_EXECUTABLE_PATHS and verifyClosedPilotPackInventory/verifyPackedExecutableModes; assemble-release-artifacts.mjs has REQUIRED_RELEASE_PAYLOAD (recording helper main + manifest + dist/native/darwin-arm64/fbank.node and hcluster.node). Existing ci.yml jobs run on macos-26 with Node 24.22.3 and DEVELOPER_DIR /Applications/Xcode_26.0.1.app/Contents/Developer for the legacy native policy; fork-release.yml must move to the GitHub `xcode-27` runner (macOS 27.0.1, GA) and select Xcode 27.3 (27C47) / SDK 27.3 — the same build installed locally at /Applications/Xcode.app/Contents/Developer — because the user designated the macOS 27 SDK as the qualified toolchain on 2026-12-18. Node 24.22.3 + pnpm 10.33.2 are provisioned under the main checkout's .agents/tooling (ignored); prefix PATH with /Users/erwindassen/Projects/dsh-asr-plugin/.agents/tooling/node-v24.22.3-darwin-arm64/bin and the worktree-local .agents/tooling/bin. Deployment target stays macOS 26.0. Release assets carry the previous release's recording helper and legacy fbank/hcluster native addons unchanged; never rebuild the helper unnecessarily (its CDHash controls TCC prompts).
Agent A (T1) provides scripts/build-apple-speech.mjs producing dist/native/darwin-arm64/apple-speech.node and dsh-asr-apple-locale and, with --report, JSON {apiVersion, minimumMacOS, addon:{path,sha256,bytes}, localeCli:{path,sha256,bytes}}. The plugin reads only src/assets/apple-speech.json (schemaVersion 1, apiVersion, minimumMacOS "26.0", addon/localeCli with path, sha256, bytes). Agent B (T2) implements the runtime reader and treats absent or placeholder hashes as not ready. The legacy fbank/hcluster/recording-helper artifacts were qualified on Apple clang 17.0.0 / SDK 26.0 and stay carried unchanged. The new Apple artifacts are qualified on Xcode 27.3 (27C47) / SDK 27.3 (Swift 6.4.4, Apple clang 21.0.0); their reproducibility across clean qualified builds is gate R7.
</context>
<task>
Implement plan task T5: wire Apple addon and locale CLI into the closed-pilot build, pack verification and assembled release payload; add a pinned inventory (src/assets/apple-speech.json) and verification/recording tooling; obtain hashes from a qualified macOS 27 SDK CI run (`xcode-27` runner, Xcode 27.3 / SDK 27.3) and pin them; keep legacy natives and the recording helper carried unchanged; update docs. Do not tag or publish a release yourself and do not touch the user's profile.
</task>
<motivation>
Existing release assets are rebuilt from source and verified against pinned hashes. Apple's Swift artifacts need the same treatment without touching the manifest fingerprints used by old engines. A wrong or unpinned artifact would ship unqualified binaries with permission or reproducibility risk.
</motivation>
<requirements>
1. Add scripts/release/apple-speech-inventory.mjs (or equivalent) that: verifies the two artifacts against src/assets/apple-speech.json (sha256, byte length, existence, CLI executable mode, addon loadable via a Node child calling describe()); asserts the qualified toolchain before building (Xcode 27.3 build 27C47 / SDK 27.3, Swift 6.4.4, Apple clang 21.0.0; Node 24.22.3; pnpm 10.33.2); only under an explicit record flag in the qualified CI environment emits/writes the pinned JSON from build-apple-speech.mjs --report. Environments not matching the qualified toolchain must refuse to record and must produce a clear error if verifying against pins. Local builds use the same Xcode 27.3 and must reproduce CI-pinned hashes, but pins are recorded from CI.
2. Create src/assets/apple-speech.json only with real hashes from a qualified build. Before that, wire the flow so a CI run on the feature branch or PR emits apple-speech-build-report.json as an uploaded workflow artifact (add workflow_dispatch if needed). Use GitHub CLI (logged in as erwindassen, repo remote `origin` is the fork) or the workflow artifacts to obtain the qualified report, then commit the pinned hashes. If you cannot access a qualified run, STOP at this step and report exactly what the Lead must run; do not invent hashes. Do not copy unqualified local binaries.
3. Integrate into the release build: add a package script (for example build:apple-speech) and extend build:closed-pilot so the Apple build runs before the pack verification step; ensure ordinary pnpm run build / check stays lightweight and does not require Swift. Extend CLOSED_PILOT_NATIVE_ASSETS and materialize-closed-pilot-natives.mjs so Apple artifacts are built and verified in the closed-pilot flow, without adding Apple entries to manifest.json or supply-chain.json. Keep the recording helper build path unchanged and carried from the previous artifact.
4. Extend closed-pilot-pack.mjs verification: inventory includes Apple addon and CLI with expected hashes; executable modes include the CLI (and addon as loadable file per existing conventions); smoke includes describe() on the addon and `locales --json` from the CLI in a Node child; no GPU/OS-26 transcription in pack smoke (keep it fast and TCC-free), leave transcription to integration tests.
5. Extend assemble-release-artifacts.mjs REQUIRED_RELEASE_PAYLOAD and any file-set checks to include dist/native/darwin-arm64/apple-speech.node and dist/native/darwin-arm64/dsh-asr-apple-locale; ensure package "files" allowlist already carries dist (verify). Check that release assembly still includes the previous helper unchanged (no helper rebuild when sources unchanged).
6. Workflows: inspect .github/workflows/ci.yml and fork-release.yml; add the Apple build + inventory verification with the qualified toolchain and artifact report upload where needed. Move fork-release.yml to runs-on `xcode-27` and select Xcode 27.3 (27C47) via DEVELOPER_DIR so its artifacts use the qualified Xcode 27.3 / SDK 27.3. Leave legacy ci.yml jobs' runner labels, Node versions and Xcode 26.0.1 pins unchanged (they qualify the carried fbank/hcluster/recording-helper), do not weaken existing checks, and do not touch unrelated jobs. Ensure fork-release still builds and pushes release/desktop and publishes the archive + SHA256SUMS on tag, without rebuilding legacy natives or the recording helper if sources are unchanged.
7. Reproducibility evidence: on the qualified runner, compare hashes from two clean builds of the Apple artifacts (for example a CI step or an explicitly documented second run). Report both digests. If they differ, STOP and report with evidence; do not adopt a non-reproducible policy silently.
8. Update docs: README engine list plus macOS 26+ requirement and qualified locales; docs/model-assets.md explaining OS-managed Apple assets, no download, identity and inventory; docs/development.md engine capability table, addon build and worker boundary; docs/publishing.md if payload/release instructions change. Only system frameworks are linked, so add notices only if required by project policy.
9. Local verification: run the smallest script tests/checks (for example a local build via build-apple-speech.mjs with Xcode 27.3 / SDK 27.3 into dist, reproducibility comparison if available, pack verification negative tests, assemble dry run if available). Use DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer and Node 24.22.3 + pnpm 10.33.2. Report what could not be verified locally. Run pnpm run check and git diff --check if your changes touch checked files.
</requirements>
<constraints>
- Write scope: src/assets/apple-speech.json, scripts/release/**, scripts/materialize-closed-pilot-natives.mjs, scripts/closed-pilot-pack.mjs, scripts/verify-closed-pilot-pack.mjs if present, scripts/assemble-release-artifacts.mjs, .github/workflows/*.yml (minimal additions), docs/README updates. Do not edit plugin runtime TS (src/asr, src/worker, src/client, src/apple-speech, src/assets other than apple-speech.json), native/** except reporting issues in scripts/build-apple-speech.mjs to the Lead, package.json dependencies/lockfile, manifest.json or supply-chain.json.
- Never hand-edit release/desktop or push tags; the Lead handles release after QA and user sign-off. Do not touch ~/.dsh/profiles/desktop. No new npm dependencies. Clean up only your own temp output; do not delete previous release artifacts or caches.
- Pinned hashes must come from the qualified CI environment (`xcode-27` runner, Xcode 27.3 / SDK 27.3); local builds use the same Xcode 27.3 and must reproduce them but do not commit pins before CI reproduces them. Keep the recording helper and legacy fbank/hcluster addons unchanged to avoid new TCC prompts and identity churn.
</constraints>
<output_format>
Markdown: Summary, Changed files, Artifact hash evidence (qualified run URLs/IDs, both reproducibility builds), Local verification results, What remains for the Lead (if anything), Risks and follow-ups.
</output_format>
<success_criteria schema_version="1">
<criterion id="E1" verification_method="rule"><description>Apple artifacts are in the release path.</description><rule type="predicate">build:closed-pilot and assemble allowlist include the addon and CLI; pack verification checks hashes and executable mode; manifest.json and supply-chain.json unchanged.</rule></criterion>
<criterion id="E2" verification_method="rule"><description>Hashes are real and pinned.</description><rule type="predicate">src/assets/apple-speech.json contains non-placeholder hashes matching a qualified CI build report; verification passes on a subsequent qualified run.</rule></criterion>
<criterion id="E3" verification_method="rule"><description>Reproducibility is demonstrated.</description><rule type="predicate">Two clean qualified builds produce identical addon and CLI sha256 values; both reported. If not, the task is reported blocked instead of passing.</rule></criterion>
<criterion id="E4" verification_method="rule"><description>Recording helper is carried unchanged.</description><rule type="predicate">Release payload comparison shows the recording helper bytes/mode unchanged from v0.3.0-fork.1 and no helper rebuild was introduced.</rule></criterion>
<criterion id="E5" verification_method="rule"><description>Documentation is updated.</description><rule type="predicate">README, docs/model-assets.md, docs/development.md (and publishing if needed) describe Apple requirements, assets, identity and build; links and consistency checks pass.</rule></criterion>
<criterion id="E6" verification_method="judge_prompt"><description>Release report is complete and truthful about local limits.</description><judge_prompt>Check the report contains qualified run identifiers, both build hashes, local verification commands and explicit limits, and distinguishes what was actually run. Score 8 or higher to pass.</judge_prompt></criterion>
</success_criteria>
</spec>
```

---

## Agent F — `qa-verifier`

```xml
<spec version="1.0">
<role>Independent QA and verification engineer: black-box testing of a DSH plugin feature across public boundaries; no product code edits.</role>
<context>
Repository: /Users/erwindassen/Projects/dsh-asr-plugin/.agents/worktrees/apple-speech (branch apple-speech).
Read first: AGENTS.md, README.md, CONTEXT.md, docs/development.md, docs/model-assets.md, docs/publishing.md, .dsh/apple-speech-design.md (all, especially section 4 verification matrix and section 5 gates R1-R10), .dsh/apple-speech-plan.md.
The feature adds engine "apple" (macOS 26+ SpeechTranscriber addon in workers, host locale CLI install, self-punctuated adapter, Apple identity outside manifest.json). Existing engines Paraformer/Parakeet and existing processing identities must not change. Test environment: this Mac, arm64, macOS 27.2.1, Node 24.22.3 via the toolchain the Lead set up, synthetic fixtures only. The user's desktop profile (~/.dsh/profiles/desktop) and running DSH must not be touched; use isolated DSH_HOME and a separate dev profile/port. Release artifacts come from qualified CI (Agent E) on the `xcode-27` runner with Xcode 27.3 / SDK 27.3; local builds use the same qualified Xcode 27.3 / SDK 27.3 toolchain for integration evidence.
Sub-agents deliver: A native addon + CLI + integration spec; B engine core + identity tests; C adapter + worker wiring; D locale RPC + settings UI; E release wiring + hashes.
</context>
<task>
Implement plan task T6: independently verify the completed feature against the design's verification matrix and gates. Run all checks and relevant tests end-to-end, inspect the diff for forbidden changes, exercise Apple Speech in an isolated DSH profile (record synthetic speech in en_US and zh_CN, verify draft to committed transcript, speaker labels, identity persisted, switching engines), and write a verification report. You must not fix product code; report defects with exact reproduction to the Lead.
</task>
<motivation>
Coverage alone is not evidence. This feature crosses native code, workers, processing identity, RPC, UI and release packaging; an independent pass is needed to catch identity drift, ternary fallthroughs, manifest changes, permission prompts and silent "ready" states before the user's profile is touched.
</motivation>
<requirements>
1. Inventory and diff audit: confirm manifest.json and supply-chain.json are byte-identical to baseline; recording helper sources unchanged; no new npm dependencies; no hard-coded secrets; no network or SQLite usage in workers; plan write scopes respected. Report every deviation.
2. Static and unit verification: run pnpm run check, git diff --check, the full test suite and build; run identity golden vectors and confirm Paraformer/Parakeet hashes equal baseline; inspect the capability routing for apple fallthroughs and settings readiness for missing addon/hash mismatch/old OS/uninstalled/non-allowlisted locale.
3. Native evidence: run Agent A's gated integration test on this Mac; confirm forked Node 24 child transcription works, no TCC prompt appears, locale CLI JSON shapes, error codes and RSS behavior. Independently reproduce at least one transcription of synthetic en_US and one zh_CN fixture.
4. End-to-end in an isolated environment: follow existing integration harness patterns (tests/integration/dsh-assembled.spec.ts and docs/development.md) to start DSH with an isolated DSH_HOME and a dev profile using the built plugin; use dynamic ports. Select Apple Speech, choose en_US (installed) and install a missing allowlisted locale if the OS permits; record or import synthetic speech; verify the transcript is committed, speaker labels appear where expected, processing identity in the meeting row is the Apple identity (engine apple, punctuationModelFingerprint null, hashes valid), and re-opening shows it. Switch to Paraformer/Parakeet and verify unchanged behavior. Clean up only resources you created.
5. UI and RPC evidence: exercise apple-speech/locales and apple-speech/install validation through the public boundary or test harness; verify UI states and bilingual strings from client tests; verify unsupported OS and missing addon produce structured unavailable results without throwing.
6. Release evidence: inspect Agent E's changes and any qualified CI report; confirm pinned hashes are non-placeholder, match the reported CI build, two builds match, payload allowlist includes addon and CLI with executable mode, recording helper carried unchanged, and docs updated. If qualified CI evidence is missing, say so and mark those criteria unverified rather than passing them.
7. Write .dsh/apple-speech-verification.md: one row per design verification-matrix area and one per success criterion across A, B, C, D, E, F with PASS/FAIL/UNVERIFIED, the command or observation used, and exact evidence. Add tests only (no product changes) if a gap needs a regression test; list any new test files. Report honestly any unresolved gate, limitation or flaky result.
</requirements>
<constraints>
- Write scope: new tests under tests/** and .dsh/apple-speech-verification.md only. Do not modify product source, scripts, workflows, native code, dependencies, manifest.json, supply-chain.json or release branch files.
- Never access user recordings, credentials or the user's desktop profile; use synthetic TTS fixtures and isolated DSH_HOME with dynamic ports. Clean up only what you created. No network calls to third-party services; no new npm dependencies. English output.
</constraints>
<output_format>
Markdown: Verdict, Criteria table (PASS/FAIL/UNVERIFIED with evidence), Commands run with results, E2E observations, Defects found (reproduction, expected vs actual), New tests added, Residual risks and unverified items. The same content goes to .dsh/apple-speech-verification.md.
</output_format>
<success_criteria schema_version="1">
<criterion id="F1" verification_method="rule"><description>Diff audit passes.</description><rule type="predicate">Report states manifest.json and supply-chain.json are unchanged, recording helper untouched, no new dependencies and no forbidden writes; any exception is listed as a defect.</rule></criterion>
<criterion id="F2" verification_method="rule"><description>Checks pass.</description><rule type="predicate">pnpm run check, git diff --check, build and relevant tests exit 0; identity golden vectors match baseline.</rule></criterion>
<criterion id="F3" verification_method="rule"><description>Native evidence reproduced.</description><rule type="predicate">Report includes independent synthetic en_US and zh_CN transcriptions, TCC observation, locale CLI shapes and RSS evidence from this Mac.</rule></criterion>
<criterion id="F4" verification_method="rule"><description>Isolated end-to-end works.</description><rule type="predicate">Isolated DSH profile records and commits Apple transcript, shows speaker labels, stores the Apple identity, and switching to an existing engine behaves unchanged; commands and observations are in the report.</rule></criterion>
<criterion id="F5" verification_method="rule"><description>Every matrix area and criterion has an honest status.</description><rule type="predicate">The verification report contains rows for all design verification-matrix areas and A-F criteria; each is PASS, FAIL or UNVERIFIED with evidence, and missing qualified CI evidence is marked UNVERIFIED.</rule></criterion>
<criterion id="F6" verification_method="manual"><description>No unresolved gate remains before release.</description><rule type="predicate">The Lead reviews the report and confirms no open FAIL or UNVERIFIED item affects R1-R10 before release.</rule></criterion>
</success_criteria>
</spec>
```
