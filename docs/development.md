# Development reference

## Build environment

Use Node.js 24.22.3 or newer within the 24.x series and pnpm 10.33.2, as declared in `package.json`.
Install dependencies from `pnpm-lock.yaml`.
The 0.3.x release line is qualified against DSH 0.3.0-rc.2.
The native build pins `node-gyp` 12.4.0; dependency install-script permissions
are declared in `pnpm-workspace.yaml`.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run check
pnpm run build:closed-pilot
```

`build` generates TypeScript and client outputs.
`build:closed-pilot` additionally compiles native add-ons, builds and ad-hoc signs
the recording Helper, and verifies package contents. It requires no Developer ID
credentials or model weights. The script name is retained for compatibility.
The TypeScript build alone does not produce a complete recording package.
Run `build` before the first `check` in a new checkout to generate asset manifests.
`check` ends with an ordinary build that clears complete package outputs;
run `build:closed-pilot` afterward when preparing a recording package.

The FBank and hcluster hash checks require Apple clang 17.0.0
(`clang-1700.3.19.1`) and macOS SDK 26.0. Their resolver selects matching Command
Line Tools when `DEVELOPER_DIR` is unset and validates an explicit selection.
Helper builds use their own selected Apple toolchain. Record the actual compiler,
SDK and build environment when comparing Helper bytes.
A different compiler or SDK requires qualification; changing expected hashes
alone does not establish equivalence.

### Apple Speech artifacts

The Apple Speech addon (`apple-speech.node`) and locale CLI
(`dsh-asr-apple-locale`) target macOS 26 or newer and are built only with the
qualified xcode-27 runner: Xcode 27.3, Apple clang 21.0.0, macOS SDK 27.3,
Node.js 24.22.3 and pnpm 10.33.2 on darwin/arm64. `build:closed-pilot` probes
that toolchain before building them, and on a machine that keeps another Xcode
for FBank and hcluster, `DSH_APPLE_SPEECH_DEVELOPER_DIR` selects the Xcode 27.3
developer directory for this build only.

`src/assets/apple-speech.json` pins the API version, minimum macOS and the
SHA-256 and byte length of both artifacts. The ordinary build copies it to
`dist/assets/apple-speech.json` when it exists. Release builds require the pin;
record it with the `apple-speech-qualification` workflow on the xcode-27 runner
(`pnpm run qualify:apple-speech` writes a candidate descriptor from two
independent builds after hashing and a runtime smoke). Qualifying compares the
new artifacts against any existing pin and never publishes.

```sh
pnpm run build:apple-speech    # build the Apple Speech artifacts and report
pnpm run verify:apple-speech   # hash and smoke an existing build
pnpm run build:closed-pilot    # legacy FBank/hcluster, Apple Speech and Helper
pnpm run build:closed-pilot:legacy  # legacy FBank/hcluster and Helper only
```

`build:closed-pilot:legacy` and `pack:release:legacy` keep the pre-Apple
payload for machines without the xcode-27 toolchain. `prepare:apple-release`
builds the complete release tree on the xcode-27 runner without rebuilding the
recording helper or the legacy addons: it carries them from the previous
`release/desktop` tree and verifies their bytes against the recorded pins.
Build the package once with `pnpm run build` before calling it.

## Module contracts

DSH owns lifecycle, configuration, UI and localization, sessions and workspaces,
Tools/Approval, Jobs and Subprocess. The plugin owns managed audio, meeting
persistence, model delivery, recording protocols and ASR/speaker processing.

`engines.dsh` and the DSH peer ranges admit the DSH 0.3 series from
0.3.0-rc.2, with an upper bound below the next series, including its
prereleases. This lets an update within the admitted series load the same
package without a compatibility prompt. Admission covers the declared range.
Release qualification records the exact hosts tested; the fork release line is
qualified against DSH 0.3.0-rc.2. The previous 0.2 builds remain available under
their `v0.2.0-fork.N` tags and are not upgraded in place by these manifest ranges.

Development dependencies target DSH 0.3.0-rc.2, Cordis 4.2, schemastery 3.20 and
React 19.3. The recording HTTP adapter registers protected routes and the
WebSocket upgrade with the DSH web server, declaring `auth: "required"` so the
host authenticates requests before the plugin handler runs. Do not add a
loopback-only check or admit requests a second time inside the handler: DSH owns
that boundary for both HTTP and upgrade traffic. The client artifacts register
their compiled stylesheets as module metadata, keyed by package-relative path,
instead of injecting style elements into the document. The client coordinator
normalizes composer send states before applying the meeting reference policy.
Check upgrade-route registration, host admission of both transports, and the
client module metadata when touching this boundary. `probe:p0-07:config`
checks the CLI against the development host version.

The plugin's own text scales through two client-side CSS custom properties,
`--dsh-asr-font-family`, `--dsh-asr-font-size` and `--dsh-asr-settings-font-size`,
set from `ui_font_family` and `ui_font_scale` by `src/client/appearance.ts`. The
panel and the settings page each read their own base size, so a rule that
hard-codes a px `font-size` on a text surface would silently ignore the setting;
`tests/unit/appearance-settings.spec.ts` fails when one appears. A family that
could close the CSS declaration is refused by the config schema and again by
`isSafeFontFamily` before it reaches a style attribute.

Release preparation follows [publishing](publishing.md). The development
manifest remains private.

`src/index.ts` adapts DSH to `MeetingApplication`. The Repository stores meeting,
transcript-version and audio facts. A RecordingSession owns one live recording,
its tracks and provisional draft. Domain definitions are in [CONTEXT.md](../CONTEXT.md).

ONNX and native inference run in Workers. Batch Workers read managed audio and
verified assets and return results. Recording Workers may write only within their
session work root. Workers do not use network or SQLite.
Product child processes use DSH Subprocess. The signed Helper owns capture,
macOS permission interaction, chunks and watchdogs.

Open knowledge base ingestion is host code plus one child Agent. `src/okf/contracts.ts`
holds the shared types and ports; storage keeps attempt state in `okf_ingestion`;
`src/okf/git-transaction.ts` makes one ingestion one commit; `src/host/okf-host.ts`
wires the slices into `apply`. Bundle writes use `node:fs` from host code because
the child Agent's workspace is the bundle itself. See [okf](okf.md).

Speaker attribution is one row per meeting and label in `meeting_speaker_names`;
`src/transcripts/speaker-attribution.ts` owns normalisation and the problem kinds,
the export control validates a map against the committed labels before it touches
a file, and the renderer substitutes only the label surface. See
[speaker attribution](speaker-attribution.md).

Meeting references contain explicit IDs in individual messages. Transcript
projections read a fixed version with stable cursors. Exports are deterministic
derivatives of committed text and require host approval for file writes. There is
one export action: the current meeting is saved as a single Markdown file, and the
destination always comes from the native save dialog (`transcripts/save-file-picker.ts`,
an AppleScript `choose file name` behind the subprocess seam), never from a stored
folder setting.

Importing from the panel is one more dialog behind the same subprocess seam:
`meetings/import` takes an empty payload, opens `transcripts/file-picker.ts` (an
AppleScript `choose file`), and runs `MeetingApplication.startImport` on the path
the dialog returned. The path never crosses RPC; the reply carries the started
meeting and job ids, or `cancelled` with nulls when the dialog was dismissed. A
host without the picker answers the endpoint as unknown rather than crashing.

Draft revisions are replaceable and separate from committed transcript versions.

## Model and recording lifecycle

Processing identity is captured for each attempt. Base mode preserves recognized
words and timestamps. Verified installed punctuation applies to new attempts;
damaged installed punctuation blocks preparation until repaired.
See [model assets](model-assets.md).

The identity also records the recognizer family (`paraformer` or `parakeet`).
A self-punctuating engine reports per-chunk punctuation in its draft and runs the
punctuated block path without loading a punctuator, so `enhanced` mode may carry
a null punctuation fingerprint for it. Identity fields are hashed, so changing
the configured engine invalidates cached drafts while committed transcripts keep
the fingerprint they were produced with.

Recorder expansion can prepare models without creating a meeting, job or capture
session. Each start verifies runtime assets and performs fresh silent permission
admission before meeting or job creation. Permission results are not cached.
System-audio verification failure can reflect permission or output routing.

The recording model process can retain verified resources across sequential
meetings with the same engine, mode and installation roots. Audio readers, drafts,
VAD state, speaker clusters and result caches are fresh for every meeting.
Five idle minutes release resources; import or retranscription releases idle
recording resources. Failure or cancellation disposes the process.

Recording protocol v1 runs within model-process protocol v1. A matching
`session_end` settles inference, forwarding and cleanup before logical EOF and
outcome are exposed. Logical completion does not establish physical exit.
Host shutdown awaits process-tree exit before releasing the data-root lease.
Batch RUN v2 retains its physical-exit contract.

## Verification

### Continuous integration

[CI](https://github.com/huliux/dsh-asr-plugin/blob/main/.github/workflows/ci.yml)
runs on pull requests to `main`, pushes to `main`, and manual dispatch. Its
three checks are:

- **Typecheck and tests**: on macOS ARM64 with Node.js 24 and the manifest's
  pnpm version, install the frozen lockfile, generate assets, then run `check`.
- **Site and links**: build the public site and check its local links on Linux.
- **Native build and package**: on macOS ARM64 with Node.js 24.22.3 and Xcode
  26.0.1, verify the qualified clang/SDK, build the complete package, independently
  rebuild FBank, run the built-plugin and Helper integration suites, and verify
  public archive preparation. The job then installs the archive under the npm
  `latest` DSH host in an isolated profile and checks authenticated recording
  RPC, meeting references, tool approval, and missing-model behavior. Pinned
  native hashes remain enforced.

The native package job also runs weekly against the current DSH release. A
failed run flags the host version or integration for maintainer review. The
same probe can be run locally against a chosen CLI with
`P1B_DSH_BIN=/absolute/path/to/dsh node scripts/probe-dsh-recording-rpc.mjs /absolute/path/to/package.tgz --tools`.

Actions are pinned to commit SHAs. Jobs have read-only repository permissions,
do not persist checkout credentials, and use isolated temporary `DSH_HOME`
directories. CI does not publish packages, deploy the site, download model
weights, or access existing user profiles. The separate Pages workflow deploys
the site after relevant `main` changes.

The separate [dependency graph workflow](https://github.com/huliux/dsh-asr-plugin/blob/main/.github/workflows/dependencies.yml)
submits a complete pnpm lockfile snapshot on every `main` push and supports
manual dispatch. It uses the declared pnpm version's `list --lockfile-only`
output, including development and cross-platform optional dependencies, without
installing project packages or running their lifecycle scripts. Shared packages
retain runtime scope when reachable from a production dependency. A stable
detector/correlator replaces prior snapshots, and obsolete commits are skipped.
Only this submission job has `contents: write`, as required by GitHub's dependency
submission API; the token is exposed only to its final API step. It does not
dismiss alerts. This keeps the submitted graph current when native manifest
rescanning and alert results become inconsistent. Confirm alert state separately
from a successful snapshot upload.

CI's synthetic tests and signature checks do not establish microphone or system
audio permission behavior, non-silent physical capture, model accuracy, or a
supported OS matrix. Model-backed and real recording journeys remain release
qualification steps in [publishing](publishing.md). A runner toolchain change
must pass the existing qualification checks; do not update binary hashes merely
to make CI pass.

### Local and opt-in checks

`pnpm run check` runs type checking, ordinary tests and the TypeScript/client build.
Opt-in tests require the resources named by their environment gates.
Ordinary checks do not measure speech accuracy, recording permission behavior
or a complete supported OS matrix.

| Command | Additional resources |
| --- | --- |
| `pnpm run probe:native:fbank` | Qualified Apple toolchain |
| `pnpm run probe:native:recording-helper` | Apple toolchain |
| `pnpm run test:workers:real` | Verified models and applicable audio fixtures |
| `pnpm run probe:p1a-06` | Complete package |
| `pnpm run probe:p1c` | Isolated installed DSH artifact |

The FBank probe builds the complete package before comparing the packaged add-on
with an independent source rebuild. It needs no pre-existing `data/assets` tree.

Use synthetic fixtures, isolated `DSH_HOME` directories and dynamic ports.
Existing user profiles require task-specific authorization. Clean only owned
test resources. Keep recordings, transcripts, models, databases and generated
artifacts outside Git.

Changes to frozen processing algorithms or constants increment
`src/assets/manifest.json` `algorithmRevision`. Asset changes update sizes and
hashes. Retain vendored licenses, provenance and local modification notices.
The default Helper uses ad-hoc signing. A Developer ID build must configure and
verify its own identity and qualify the resulting permissions and update behavior.

Release preparation is specified in [publishing](publishing.md).
