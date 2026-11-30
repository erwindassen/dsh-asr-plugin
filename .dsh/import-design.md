# Import-audio: binding design decisions (all worktrees)

Read `.dsh/reprompted-feature.md` first. This file freezes the cross-worktree contract so three
branches merge cleanly. If code in your worktree demands a change here, note it in your final
report — do not silently diverge.

## Ownership map

| Worktree | Branch | Owns |
|---|---|---|
| `.worktrees/import-storage` | `feat/import-audio-storage` | `src/storage/managed-audio-store.ts` (+ its test), `src/transcripts/file-picker.ts` (+ unit test), the hard-link mechanism and its fallback |
| `.worktrees/import-host` | `feat/import-audio-host` | `src/recording/rpc-contract.ts`, `src/recording/host-rpc.ts`, `src/index.ts`, `docs/*` contract text, `tests/integration/recording-host-rpc.spec.ts` |
| `.worktrees/import-ui` | `feat/import-audio-ui` | `src/client/*` (client method, hook, controls, view, locale keys), client tests |

Do not edit files owned by another worktree. You MAY read any file and MAY write new test files
that live under your own area. If you believe a shared file must change, say so in your report.

## 1. Storage: `ManagedAudioStore` gains a hard-link attempt

`OpenVerifiedAudioInput.persistInto(paths)` keeps its whole preflight (mkdir/chmod/rm temp/
`wx` open/copy/sha256/re-verify/sync/rename). Add a link attempt ahead of the copy, inside the
same try/error handling:

- Inject a link primitive (constructor/options seam, default = real one) so tests can force
  `EXDEV` and other failures without a real second volume. Name it clearly, e.g.
  `linkSource: (sourcePath: string, destinationPath: string) => Promise<void>`.
- Real implementation: spawn nothing; use Node `fs.link` semantics via DSH Subprocess or the
  `link` syscall equivalent the project already permits. Note: `fs/promises.link` refuses to
  replace an existing entry (`EEXIST`), so `rm(destination, {force:true})` first, inside the same
  guarded block that already removes the temp file.
- After the link, re-open/stat the destination and require: same `dev` and `ino` as the verified
  handle's stats, same `size`, same `mtimeNs`. Then `chmod(destination, 0o600)`. Then hash the
  bytes from the verified handle exactly like the copy path does, so `sourceSha256` is measured
  identically either way.
- Any failure of the link step (EXDEV, EEXIST, EPERM, re-verification mismatch) is NOT an import
  error: fall through to the existing copy path so the import still succeeds.
- The user's original file is never modified, moved or removed. A failed link must leave neither
  the destination entry nor anything else behind.
- `ManagedSource` contract is unchanged (`sourceFormat`, `sourcePath`, `sourceSha256`,
  `sourceSizeBytes`).

## 2. Picker: `src/transcripts/file-picker.ts`

Sibling of `directory-picker.ts`, same seam and same `DSH Subprocess` usage
(`subprocess.spawn({ argv, cwd: "/", stdio: { stdin: "ignore", stdout: {maxBytes}, stderr: {maxBytes} }, graceMs })`,
`handle.waitForExit(bounded)`, `handle.collected.stdout?.readFrom(0).text`). API:
`createMacFilePicker({ subprocess, timeoutMs? }): (signal?) => Promise<string | null>` where
`null` means the user cancelled (`-128` / "User canceled" in stderr), and `PickerError`
(`cancelled` never escapes as an error; `timeout` / `failed` do).

AppleScript passes paths as ARGV, not interpolated into the script source. Verified on this
machine: `osascript` refuses `-e` script lines after a `--` separator ("Expected end of line but
found end of script"), so pass the script as ONE `-e` body that takes `on run argv`, and pass
the default directory as `argv` items. `choose file` types are restricted to the formats the
store accepts. Confirm the argv form actually runs before you rely on it.

## 3. Host RPC endpoint

Add to `RECORDING_RPC_ENDPOINTS`: `"meetings/import"`. Payload: empty object (exact-validated).
Result (also exported so the client can type it):

```ts
export interface RecordingImportRpcResult {
  outcome: "imported" | "cancelled";
  meetingId: string | null;
  jobId: string | null;
  status: "processing" | null;
}
```

`imported` carries the `ImportMeetingStarted` ids; `cancelled` carries nulls. A picker failure
is a normal RPC failure. `registerRecordingHostRpc` receives the picker as an optional trailing
callback (same shape as `chooseOkfDirectory`), wired in `src/index.ts` through
`createMacFilePicker({ subprocess })` using the `subprocess` already constructed there. When the
host has no picker capability the endpoint returns a failure, never a crash.

## 4. Client

`RecordingRpcClient.importAudio(): Promise<RecordingImportRpcResult>` calling
`meetings/import` with `{}`. UI: an icon button rendered as the FIRST child of
`<RecordingControls>` (immediately before `<MainControl {...props} />`), styled with the existing
control styles and `RecordingIcon`. Disabled (`aria-disabled` + no-op) while a run is active or a
panel action is pending, with a tooltip explaining why; a `pending` visual while the call is in
flight; cancellation shows no notice; failure shows the existing error notice channel. After a
successful import, explicitly reload the stored-meetings list (do not wait for
`meetings/changed`). Locale keys in BOTH `locale/en.json` and `locale/zh.json`.

## Verification each worktree must run

`pnpm run typecheck`, `pnpm test -- <your area>`, and `git diff --check`. Report exact commands
and results. The lead runs the full `pnpm run check` on the collected branch.
