# dsh-asr-plugin

English | [简体中文](README.zh-CN.md)

[Project site](https://huliux.github.io/dsh-asr-plugin/) ·
[Getting started](https://huliux.github.io/dsh-asr-plugin/start.html)

[![npm](https://img.shields.io/npm/v/@huliux/dsh-asr-plugin)](https://www.npmjs.com/package/@huliux/dsh-asr-plugin)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

Unofficial local meeting transcription plugin for DeepSeek Harness (DSH) on Apple Silicon macOS.
The plugin imports WAV, M4A and MP3 files, records microphone and system audio,
and produces transcripts with timestamps and speaker labels. Meetings can be
referenced explicitly in DSH messages for reading and export.

![An interim meeting summary while recording continues](assets/screenshots/recording-live-summary.jpg)

This example uses a fictional, speech-synthesized meeting. While recording
continues, an `@` reference lets the configured DeepSeek model read the live draft
and generate an interim summary. The summary is a user-requested snapshot and can
change as the draft evolves. See the [workflow screenshots](assets/screenshots/README.md)
for the full example and environment details.
[Official community showcase](https://github.com/deepseek-ai/deepseek-harness/discussions/9125).

## Compatibility

| Component | Requirement |
| --- | --- |
| Host | DSH 0.2.0-rc.2, 0.2.1-rc.2, 0.2.1-rc.3, 0.2.1-rc.5, the 0.2.2 series from rc.1, or the 0.2.3 series from alpha.1 |
| Runtime | Node.js 24 |
| Platform | macOS, Apple Silicon (`darwin` / `arm64`) |
| Microphone API | macOS 13.5 or later |
| System audio and dual-track APIs | macOS 14.2 or later |

Admission covers the manifests in this repository, including the DSH 0.2.3
series from alpha.1. Published 0.1.6 predates that range, so those hosts ask for
a compatibility exemption.

These macOS versions specify API availability; they are not a tested OS matrix.
DSH desktop and Web modes both process audio on the Mac running DSH.
Windows, Linux and Intel Macs are unsupported.

## Installation

Install `@huliux/dsh-asr-plugin` from the DSH Plugins page. Web profiles also
support the CLI:

```sh
dsh plugin --profile web add --ignore-scripts @huliux/dsh-asr-plugin@0.1.6
```

For DSH 0.2.2-rc.1 and later releases in the 0.2.2 series, use plugin 0.1.6.
In the desktop Plugins page,
choose **Add plugin** and enter `@huliux/dsh-asr-plugin@0.1.6`; Web users can
rerun the command above. Restart DSH if requested. Supported hosts load this
version without a compatibility exemption. If the desktop installer reports
that the package is already installed, download the versioned `.tgz` and
`SHA256SUMS` from [GitHub Releases](https://github.com/huliux/dsh-asr-plugin/releases/tag/v0.1.6),
verify the checksum, then enter the archive's absolute path in **Add plugin**.
This update route preserves the existing plugin configuration and meeting data.

The package includes native add-ons and an ad-hoc signed recording Helper.
The Helper is not notarized; macOS may require permission or security approval
at installation and after updates. Keep system security protections enabled.

Desktop and Web profiles share the default meeting store. Run one plugin host
per data directory. Preserve meeting and model data when replacing a package.

For package verification, local archive installation and release channels, see
[distribution](docs/distribution.md), which also explains installing a fork's
prebuilt `release/desktop` branch. Source downloads require the complete
[source build](docs/development.md) before recording. Report installation problems
through [GitHub Issues](https://github.com/huliux/dsh-asr-plugin/issues), including
the plugin, DSH, Node.js and macOS versions without meeting data or credentials.

## Model preparation

In plugin settings, download the base models (approximately 278 MiB).
Optional punctuation models require approximately 274 MiB and apply automatically
to new recordings, imports and retranscriptions after verified installation.
Existing tasks and transcripts retain their processing mode. A damaged installed
punctuation pack must be repaired before starting new tasks.

Models are downloaded from pinned upstream revisions and verified by size and
SHA-256 before installation. Weights are excluded from Git, npm and GitHub Releases.
Enabling the plugin does not initiate a model download. Downloads support
cancellation and retry; complete verified files can be reused after failure.
See [model assets](docs/model-assets.md) for sources, proxy behavior and offline staging.

## Text appearance

**Appearance** in plugin settings sets the typeface and text size for the
recorder panel and that same settings page. Text size is a multiplier from 0.75×
to 1.75×, applied to each surface's own base size; a preview shows the result
before you save. Leave the family empty to keep DSH's typography.

The two values live in `ui_font_family` and `ui_font_scale`. Both are volatile
config fields, which is what lets the settings page write them without a restart —
the Host refuses a settings write to a field that is not volatile. They affect
only the plugin's own text, never the DSH conversation, and they never reach
exported transcripts or the knowledge bundle.

## Recording and meeting access

Use **Recording permissions** in plugin settings to check microphone and system
audio access. Each recording start performs fresh admission checks.
A failed system-audio check may reflect permission, output volume or device
routing. Silence during a recording does not establish a permission denial.

Expanding the recorder prepares models without capturing audio. Sequential
recordings can reuse loaded model resources, which are released after five idle
minutes. Audio, drafts and speaker state remain separate for each meeting.

Select a DSH session to record, or ask the DSH agent to import an absolute local
audio path. Use the `@` picker to reference a meeting and request reading or export.
The panel's import action opens the native "choose file" dialog and starts the
same transcription run from the chosen audio file. File writes use DSH Approval.
Meetings persist independently of DSH sessions and workspaces.

The compact recorder shows the active capture controls:

![Compact recorder during system-audio recording](assets/screenshots/recording-active.jpg)

Expand it to view elapsed time, track states and the live transcript draft:

![Expanded recorder with recording status and live draft](assets/screenshots/recording-expanded.jpg)

For imported audio or after recording, reference a meeting to summarize its
committed transcript:

![A referenced demo meeting summarized into decisions and action items](assets/screenshots/meeting-summary.jpg)

Audio inference runs locally after model preparation. Reading a transcript with
an LLM can send its content to the provider configured in DSH; host configuration
and provider terms govern that operation.

## Speaker attribution (optional)

Detected voices are labelled `Speaker A`, `Speaker B`, … Exports can carry the
real names instead: open **Speaker attribution** in the recording panel's save
area and type a name next to a label. Only the label surface of the export
changes — the `speaker:` line in Markdown, the `[label]` token in plain text and
the cue line in SRT/VTT — never the transcript text or the timings. Names are
stored per meeting, so they also appear in the bundle's copy of the transcript.
Leaving a field empty keeps the label.

See [docs/speaker-attribution.md](docs/speaker-attribution.md) for the stored
schema, the validation rules and the failure behaviour.

## Open knowledge base (optional)

Each committed transcript can be summarised into an OKF bundle: a meeting page
with extracted entities, concepts, action items and deadlines, linked to a copy of
the transcript, plus generated indexes for upcoming deadlines and pending actions.
The bundle lives in `<DSH data dir>/dsh-asr-plugin/okf` unless **Open knowledge
base → Bundle folder** points elsewhere; an empty value switches the feature off.
The folder becomes a Git repository and one ingestion is one commit, so every
change is inspectable and reversible. Automatic ingestion is on by default and can
be switched off; `/asr-ingest <meeting-id> [--force]` re-runs it manually.

See [docs/okf.md](docs/okf.md) for the layout, the transaction and rollback rules,
and the failure and privacy guarantees.

## Limitations

- Speaker labels distinguish voices within a meeting; they do not establish
  personal identity. Recognition and speaker accuracy depend on input conditions;
  no general accuracy benchmark is reported.
- Three fixed model weights currently have one verified provider. A provider
  outage can prevent installation; same-named weights cannot be substituted.
- Sent message history can show an internal meeting-reference link even when
  the picker and composer display the meeting title.

## Development and licensing

See [development](docs/development.md) for source builds and verification,
[CONTRIBUTING.md](CONTRIBUTING.md) for contributions, and
[publishing](docs/publishing.md) for package preparation.

Project-owned source is licensed under [Apache-2.0](LICENSE). Third-party source
and models retain their respective terms; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and the notices in `third_party/`
and vendored native directories.

## Support and contact

- Usage questions, bug reports and feature requests:
  [GitHub Issues](https://github.com/huliux/dsh-asr-plugin/issues).
  See [support guidelines](SUPPORT.md) for useful diagnostic information.
- Collaboration and private inquiries:
  [dasenrising@gmail.com](mailto:dasenrising@gmail.com).
- Security vulnerabilities: follow [the security policy](SECURITY.md) to report
  privately.
