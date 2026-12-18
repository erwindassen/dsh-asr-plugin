# Apple Speech engine — implementation and release plan

Status: **approved 2026-12-18** (user sign-off; toolchain amended to the
macOS 27 SDK). Companion to
`apple-speech-design.md` (binding design) and `apple-speech-prompts.md`
(reprompter handoff prompts for every sub-agent).

Repo: `/Users/erwindassen/Projects/dsh-asr-plugin` (worktree). Baseline: `main`
at package `0.1.6`; `fork/release/desktop` at `v0.3.0-fork.1`; user's desktop
profile pins `github:erwindassen/dsh-asr-plugin#v0.3.0-fork.1`.

## 1. Ground rules for the whole team

- Node 24.22.3 (`<25`) and pnpm 10.33.2 from the lockfile. T0 provisioned them
  under `/Users/erwindassen/Projects/dsh-asr-plugin/.agents/tooling` (ignored):
  prefix PATH with `.agents/tooling/node-v24.22.3-darwin-arm64/bin` (main
  checkout) and `.agents/tooling/bin` (worktree-local `pnpm` wrapper). Swift
  builds run with `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`
  (Xcode 27.3 build 27C47, SDK 27.3, Swift 6.4.4, Apple clang 21.0.0), the
  qualified toolchain chosen by the user in place of Xcode 26.0.1 / SDK 26.0.
  `xcode-select` still points at the Command Line Tools. No new npm
  dependencies.
- Every task tests observable behavior at public boundaries. Smallest relevant
  tests first; `pnpm run check` and `git diff --check` before handoff; native,
  model and release changes need integration evidence as stated in the design.
- Never change `manifest.json`, `supply-chain.json`, or the computation of
  existing Paraformer/Parakeet identities. Apple is additive.
- Workers stay free of network and SQLite. Product child processes use DSH
  Subprocess. Synthetic fixtures only (macOS `say` TTS into temp files);
  isolated `DSH_HOME` directories and dynamic ports.
- Cleanup is limited to resources the operation created. Do not touch the
  user's profile (`~/.dsh/profiles/desktop`) or running DSH until the final
  install step with explicit approval. Do not rebuild the recording helper.
- Shared working directory: one writer per file at a time. Tasks below give
  write scopes; the Lead owns shared files during integration and resolves
  overlaps. Sub-agents report exact files changed, commands run and evidence.
- Planning docs under `.dsh/` are excluded in `.git/info/exclude`; force-add
  them (`git add -f`) only if/when they should be tracked, as the existing two
  `.dsh` docs were.

## 2. Work breakdown

| ID | Task | Owner | Blocked by | Write scope | Done when |
| --- | --- | --- | --- | --- | --- |
| T0 | Branch/worktree `apple-speech`; switch local toolchain to Node 24.22.3 + pnpm 10.33.2; baseline `pnpm install --frozen-lockfile`, `pnpm run check`; copy/force-add these `.dsh/apple-speech-*.md` planning docs into the worktree so every sub-agent can read them; freeze old identity golden vectors | Lead | sign-off | branch, lockfile untouched, planning docs, golden test fixture | **Done 2026-12-18**: branch `apple-speech` at worktree `.agents/worktrees/apple-speech`; docs committed; baseline green on Node 24 (build + typecheck pass; 1356 tests pass, 42 skipped; the 2 sandbox-blocked tests pass under wider access, 19/19); old hashes recorded as fixtures by T2 golden test |
| T1 | Native addon + locale CLI probe and implementation (`native/apple-speech/`, `scripts/build-apple-speech.mjs`), Node 24 fork/worker launch probe, TCC check, RSS soak, real transcription evidence | Agent A `native-speech` | T0 | `native/apple-speech/**`, `scripts/build-apple-speech.mjs`, `tests/integration/apple-speech-native.spec.ts` | Probe gate R1/R2/R3 passes; addon exports as in D3.2; qualified Xcode 27.3 / SDK 27.3 build works; evidence recorded |
| T2 | Capability table, `AsrEngine` extension, Apple identity, runtime descriptor, settings/readiness, engine selector + config schema | Agent B `engine-core` | T0 (identity golden), interface from A | `src/assets/engine-capabilities.ts`, `src/assets/processing-identity*.ts`, `src/assets/runtime-mode.ts`, `src/assets/model-settings*.ts`, `src/assets/runtime-assets-doctor.ts`, `src/apple-speech/runtime-descriptor.ts`, `src/index.ts`, `src/recording/host-rpc.ts` (validation only), `src/client/RecognizerSelect.tsx`, `src/client/model-settings-client.ts`, related unit tests | Old identity vectors unchanged; Apple identity unit-tested; selecting apple never hits Paraformer/Parakeet paths; invalid locale rejected before work starts |
| T3 | Worker runtime: `src/asr/apple/**`, `src/asr/recognition.ts`, `src/worker/asr-runtime.ts`, `src/recording/worker-runtime.ts`; adapter unit tests; long-session/soak test | Agent C `worker-runtime` | T1 probe + T2 merged | `src/asr/apple/**`, `src/asr/recognition.ts`, `src/worker/asr-runtime.ts`, `src/recording/worker-runtime.ts`, related tests | Apple loads with VAD + addon only in ASR; recording keeps diarization assets; adapter invariants tested with recorded run fixtures; 1000-chunk memory check |
| T4 | Locale service + RPCs + Apple Speech settings UI (list/status/install/progress/errors) + locale strings | Agent D `locale-ux` | T1 CLI contract + T2 | `src/apple-speech/locale-service.ts` (+ files under `src/apple-speech/**`), `src/recording/rpc-contract.ts`, `src/recording/host-rpc.ts` (apple handlers), `src/client/AppleSpeechSettings.tsx`, `src/client/ModelSettingsPage.tsx`, `src/client/model-settings-locales.ts`, Apple client tests; `src/index.ts` RPC wiring after T2 completes | host-driven install works on the dev Mac; UI lists allowlisted locales and OS state; one install at a time; failures shown; RPC contract stays compatible |
| T5 | Release wiring: inventory file, closed-pilot build chain, payload allowlist, executable modes, smoke/pack verification, workflow; record and pin qualified hashes; docs | Agent E `release-engineering` | T1 (artifact paths), T5 hash recording after T3/T4 merge & green CI | `src/assets/apple-speech.json`, `scripts/release/**`, `scripts/materialize-closed-pilot-natives.mjs`, `scripts/closed-pilot-pack.mjs`, `scripts/assemble-release-artifacts.mjs`, `.github/workflows/*.yml` (only if needed), docs | Qualified CI run builds both artifacts reproducibly; hashes pinned; pack inventory/exec modes verified; local dev docs updated; no recording-helper rebuild |
| T6 | Independent QA: full checks, fixtures, end-to-end in isolated DSH profile, compatibility on non-macOS/OS<26, regression of Paraformer/Parakeet, verification report | Agent F `qa-verifier` (Lead integrates) | T3, T4, T5 | new tests only + `.dsh/apple-speech-verification.md` | Report with commands/results; no unresolved R5/R6; known limits stated |
| T7 | Merge to main; tag `v0.4.0-fork.1`; push to `fork`; watch `fork-release.yml`; verify published release payload/archive/`SHA256SUMS` vs previous release; ask user; install into desktop profile; restart DSH; run local E2E in the real GUI (record synthetic speech, check transcript/speaker labels/identity); report | Lead + Agent E | T6 + user sign-off | main, tag, fork, then user profile with approval | Published release verified; user's desktop profile updated only after approval; real GUI evidence captured |

Dependency notes:

- T1 and T2 start together as soon as T0 is green. T2 may stub the locale CLI
  output contract (D3.3) and the addon path; the Lead merges T1/T2 before T3
  starts. If the T1 probe gate fails, stop the whole plan and report instead
  of starting T3/T4/T5.
- T3 and T4 start together once T1/T2 are merged; both write `src/index.ts`
  only via the Lead (or T4 waits until T3's `src/index.ts` edits are merged).
- T5 starts with T1's build script interface; final hash pinning happens on a
  clean qualified CI run (GitHub `xcode-27` runner with Xcode 27.3 / SDK 27.3)
  and must not be guessed locally. If T5 discovers Swift nondeterminism or
  toolchain gaps, report; local builds use the same qualified Xcode 27.3
  toolchain for integration evidence but do not become pins before CI
  reproduces them.
- T6 is last and read-mostly; it must not silently fix product code.

## 3. Sub-agent roster and prompts

The complete prompt for each sub-agent is in `apple-speech-prompts.md`
(reprompter spec-XML shape). Launch each with a fresh `subagent` and paste the
prompt verbatim; the sub-agent has no access to this conversation. Models
inherit the session model (no explicit provider/model overrides).

| Agent | Division | Scope | Excludes | Outputs |
| --- | --- | --- | --- | --- |
| A `native-speech` | engineering | Swift/N-API addon, locale CLI, probe evidence | TypeScript plugin wiring, release scripts | `native/apple-speech/**`, `scripts/build-apple-speech.mjs`, integration spec, evidence block |
| B `engine-core` | engineering | engine capability table, types, identity, config, readiness, selector | worker runtime, settings UI, native code | source files + unit tests + changed-files list |
| C `worker-runtime` | engineering | Apple recognizer, text adapter, ASR/recording worker wiring | native code, client, release scripts | `src/asr/apple/**`, runtime wiring, tests |
| D `locale-ux` | design/engineering | locale service/RPC + settings UI + i18n | native code, engine core files outside its scope | service, RPC, React UI, locale strings, client tests |
| E `release-engineering` | engineering | closed-pilot build chain, inventory, hashes, docs | plugin runtime, client, helper rebuild | scripts/JSON/workflow/docs, qualified CI evidence |
| F `qa-verifier` | testing | independent verification and report | product code fixes | new tests, verification report |

## 4. Verification matrix

| Area | Evidence required |
| --- | --- |
| Identity compatibility | Golden vectors for Paraformer (base/enhanced) and Parakeet computed on baseline before changes; unchanged after T2; legacy row parsing test; Apple identity vector test including mode/locale/OS build/addon sha differences |
| Capability behavior | Unit tests that switching any engine routes through the table (no ternary fallthrough); `usesAsset` matrix snapshots; manifest and supply-chain files byte-identical to baseline |
| Adapter | Table-driven tests from synthetic runs: English, Mandarin, word punctuation, `?!`, ellipsis, standalone punctuation, empty result, overlong result, timestamps monotonicity, ids/tokens/list invariants; malformed runs rejected |
| Worker runtime | Unit test loads Apple engine in both ASR and recording worker modes with stubbed native module; no fbank/punctuation in ASR apple asset list; recording keeps diarization assets; no Parakeet recycler for apple; close releases handle |
| Native probe | Node 24 forked child loads addon in worker-like stdio; TCC prompt check; `say`-generated en_US and zh_CN fixtures transcribe; RSS after repeated chunks flat/bounded; errors typed; locale CLI lists/installs through host only |
| Locale UX | Host RPC tests with stubbed Subprocess; UI tests for allowlist, installed/missing state, install progress, failure, disabled states; English + Chinese strings |
| Release | Qualified CI: two clean builds produce identical sha256 for addon and CLI; inventory matches; `verify-closed-pilot-pack` passes; assembled payload contains both artifacts with modes; helper carried unchanged; archive + SHA256SUMS match |
| End-to-end | Isolated `DSH_HOME` + dev DSH profile: select Apple Speech + locale, record synthetic speech (en_US + zh_CN), confirm draft → committed transcript, speaker labels, identity in meeting row, re-open, switch to Paraformer/Parakeet unchanged; import/process path; host locale install for a missing allowlisted locale |
| Regression | Full `pnpm run check`, `git diff --check`, existing suite; non-macOS/older-macOS path hides/blocks apple without breaking existing engines |

## 5. Release and local run sequence (after T6 and user approval)

1. Merge the feature branch into `main`; ensure clean build (`tsc` build and
   client configs, `pnpm run build`, tests).
2. Run the release pre-flight: `node scripts/assemble-release-artifacts.mjs --out
   <tmp> --version 0.4.0-fork.1` on the qualified outputs only if local
   toolchain is qualified; otherwise rely on CI and say so.
3. Push tag `v0.4.0-fork.1` to `fork` (workflow rebuilds with the qualified
   runner and updates `release/desktop` + GH release; per AGENTS.md the
   workflow's commit lands after any manual one). Do not hand-edit
   `release/desktop`.
4. Verify the published release: checkout tag, compare `release/desktop` file
   set against `v0.3.0-fork.1` plus `dist/native/darwin-arm64/apple-speech.node`
   and `dist/native/darwin-arm64/dsh-asr-apple-locale`; download the archive
   and `SHA256SUMS`, verify digests; confirm the recording helper bytes are
   unchanged from the previous release.
5. Ask the user before touching `~/.dsh/profiles/desktop/package.json`; switch
   the pin to `github:erwindassen/dsh-asr-plugin#v0.4.0-fork.1`, reinstall the
   plugin with the project's pnpm, restart/reload DSH.
6. Open the real DSH GUI, confirm the Apple Speech engine and locale install
   UI, record a short synthetic or user-approved real session, verify the
   committed transcript, speaker labels and identity; confirm no permission
   prompt beyond what was already granted. Report evidence and limits.

If any gate fails (R1–R10 in the design), stop and report instead of shipping a
partial artifact or weakening a constraint.

## 6. Effort shape (indicative)

T0 0.5 day; T1 + T2 1–2 days each in parallel; T3 + T4 + T5 1–2 days in
parallel; T6 1 day; T7 0.5 day. Total roughly 4–6 working days, with T1's
probe and T5's reproducibility check as the two hard gates.
