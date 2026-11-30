<role>
Senior TypeScript engineer working in a DSH (DeepSeek Harness) panel plugin: React 18 client, Node 24 host, Vitest.
You know POSIX hard-link and inode semantics and treat "the plugin's managed meeting audio" as a data contract, not a convenience folder.
</role>

<context>
- Repo: the dsh-asr-plugin checkout this prompt is executed in. Read AGENTS.md, CONTEXT.md and docs/development.md first.
- Current state: an audio file can already be imported, but only by the Agent through the `meeting_import_transcribe` tool. It reaches `MeetingApplication.startImport({ path, title?, owner, signal })`, which validates the file, calls `audioStore.openInput(path)`, then persists the bytes by copying them into the managed root (`<root>/meetings/<id>/source.<format>`) while computing the sha256 the database records. The panel's transport row (`RecordingControls` in src/client/RecordingPanelControls.tsx) renders start/stop, pause, and the two capture tracks; there is no way for a user to bring in an existing recording.
- Seams that must be reused rather than reinvented:
  - `application.startImport` — the same entry point the Agent tool uses, so an imported file is transcribed and ingested by the identical pipeline (normalize → transcribe → draft/commit) with no branch.
  - `registerRecordingHostRpc` / `RECORDING_RPC_ENDPOINTS` in src/recording/ — one host endpoint already opens a native macOS dialog for the user (`okf/choose-directory` → `createMacDirectoryPicker` in src/transcripts/directory-picker.ts via DSH Subprocess). That is the only file-selection capability available: DSH exposes no client-side file-picker API to plugins, and a browser cannot hand over a host path at all.
  - `ManagedAudioStore.openInput` and the persist path in src/storage/managed-audio-store.ts — the verified-handle preflight (regular file, ≤500 MiB, WAV/M4A/MP3, capacity check, change-detection) must keep doing exactly what it does now.
  - `useStoredMeetings` in src/client/ — already reloads on `meetings/changed`, but an import must not depend on an event round trip to show up.
- Load-bearing runtime facts:
  - Node's `fs.link` cannot replace an existing directory entry; it fails with `EEXIST` on any existing target, so the target entry must be removed inside the transaction window first, mirroring how the existing copy path removes its temporary file before opening it with "wx".
  - Cross-device links fail with `EXDEV` (e.g. plugin data root on the internal volume, audio file on an external or network volume).
  - A hard link shares one inode with the user's original file: deleting the original keeps the managed meeting intact, but editing it in place would change the managed audio, and the recorded sha256 is what detects that later.
</context>

<task>
Add a "Import audio" button immediately left of the play button in the meeting panel transport row that opens a native file picker, hard-links the chosen file into the plugin's managed meeting audio, and ingests it as a meeting through the same transcription pipeline a recording uses; import falls back to the existing verified copy when the file cannot be linked, the button is unavailable while another run is active, and the meetings list shows the new meeting as soon as ingestion starts.
</task>

<motivation>
Users already have meeting recordings from other tools. Today they must ask the agent to import them by path; a first-class button removes the agent from a routine user action and makes imported audio indistinguishable from recorded audio in the panel.
</motivation>

<requirements>
1. **Picker seam.** Extend the existing subprocess-backed dialog seam with a file picker (`src/transcripts/file-picker.ts`, sibling to directory-picker.ts): one AppleScript `choose file` invocation restricted to the audio types the store already accepts, returning the absolute path, and mapping user cancellation (`-128`) to a cancel result rather than an error. Reuse the existing PickerError/timeout/stderr-classification helpers; do not add a second mechanism or a dependency.
2. **Host RPC.** Add an `meetings/import` endpoint to `RECORDING_RPC_ENDPOINTS` with a typed payload/result in rpc-contract.ts. It opens the picker and, on a chosen file, calls `application.startImport({ path })` and returns the existing `ImportMeetingStarted` shape. A cancelled picker returns a distinct non-error result the client can ignore. The picker callback is injected through the existing `registerRecordingHostRpc` call in src/index.ts (use its trailing options object; the positional list is already long).
3. **Hard link with copy fallback.** Change the source persistence so the managed `source.<format>` is a hard link to the verified input path when the link can be created, and the current copy path otherwise (EXDEV, or the link cannot be re-verified). Whichever path runs, the returned `ManagedSource` keeps the identical contract: sourceFormat, sourcePath, sourceSha256, sourceSizeBytes — the sha256 still measured from the same verified handle, not from the path. After linking, re-verify the destination (same dev and inode as the verified handle, same size and mtime) and restrict its mode; if anything disagrees, fall back to the copy instead of failing. The user's original file must never be modified, moved, or deleted, and a rejected or failed import must not leave a link or a partial file behind.
4. **Panel UI.** Render an icon button before the start/stop control in `RecordingControls`, with tooltip and locale keys in both locale/en.json and locale/zh.json. While a run is active (recording, processing, or a pending panel action) the button is disabled and its tooltip says why; pressing it shows a pending state until the call settles, and a picker cancellation produces no error notice.
5. **List refresh.** After a successful import, reload the stored-meetings list explicitly rather than waiting for the `meetings/changed` event; the new meeting must appear in the list within the existing 4 s poll window at worst, ordinarily immediately.
</requirements>

<constraints>
- Do not add run queuing, background import, or concurrent runs: import joins the existing single-active-run rule and the button only reflects it.
- Do not change what "transcribed and ingested" means: no new pipeline branch, no second DB path, no schema change, no change to processing identities or Worker protocol contracts.
- Keep Workers free of network, filesystem and database access; the link happens on the host, in the storage layer.
- Web and desktop must behave identically because both reach the host over the same RPC; do not add a browser upload fallback that would make the two diverge.
- Do not introduce new dependencies (do not reach for Electron APIs or a dialog package when `osascript` + DSH Subprocess already work).
- macOS non-support must degrade cleanly: the button stays usable and surfaces the picker failure as an error notice, never a crash.
- Do not add unrelated refactoring or "improvements" outside the feature scope.
- Handle every edge case named in the requirements and every state the code can actually reach; do not add guards for states it cannot reach.
- Where the request is ambiguous, make the choice a careful colleague would make, state it as an assumption in the final report, and keep going.
</constraints>

<output_format>
1. Source changes, each in the module that already owns that concern (storage, host RPC, application wiring, client hook, view, locale, docs where a contract is documented).
2. Tests through public boundaries: storage-level link/fallback/refusal cases, host RPC endpoint cases, client hook and view cases; synthetic fixtures and an isolated DSH_HOME.
3. A pull request description covering what changed, verification evidence (the exact commands run and their results), and limitations (macOS-only picker, single-active-run rule, inode sharing consequences).
</output_format>

<success_criteria schema_version="1">
  <criterion id="button-opens-picker" verification_method="rule">
    <description>The import button renders before the play control and invokes the new import RPC exactly once per press.</description>
    <rule type="predicate">view test asserts the import button precedes the main control in DOM order and that a click calls the client import method once</rule>
  </criterion>
  <criterion id="hard-linked-source" verification_method="manual">
    <description>After an import on the same volume, the managed source file and the chosen file report the same device and inode, and the record's source_sha256 matches the sha256 of the linked content.</description>
  </criterion>
  <criterion id="copy-fallback" verification_method="rule">
    <description>When the link cannot be created (EXDEV or failed re-verification), the import still succeeds through the existing copy path with an identical ManagedSource contract.</description>
    <rule type="predicate">store test injects a link failure and asserts identical sourceFormat/sourceSha256/sourceSizeBytes and a distinct inode</rule>
  </criterion>
  <criterion id="identical-ingestion" verification_method="manual">
    <description>The imported file flows through application.startImport with no import-specific branch, so normalization, transcription and database ingestion are the same code path a recording uses.</description>
  </criterion>
  <criterion id="list-refresh" verification_method="rule">
    <description>The stored-meetings list is reloaded after a successful import without waiting for an event.</description>
    <rule type="predicate">client test asserts listMeetings is called again after the import call resolves</rule>
  </criterion>
  <criterion id="project-gate" verification_method="manual">
    <description>pnpm run check passes and git diff --check is clean.</description>
  </criterion>
</success_criteria>
