# Changelog

## 0.3.0-fork.1 — 2026-12-17

- Migrate the fork to DSH 0.3.x (0.3.0-rc.2 and later within the series),
  requiring Node.js 24.22.3 or later. Existing 0.2.x builds remain on the
  `v0.2.0-fork.N` tags and are not upgraded in place.
- Register recording RPC routes and the event upgrade as protected DSH
  WebServer routes, letting the host authenticate both transports before the
  plugin handler runs. Keep RPC framing, meeting persistence, transcripts,
  processing identities, Worker protocol and model contracts unchanged.
- Register compiled client styles through DSH client module metadata instead
  of injecting legacy `<style>` elements, and update client entry points for
  React 19.3 and the DSH 0.3 client API.
- Update the tool/session development harnesses and probes to the native tool
  registry, session data/store and host authentication APIs. Keep native
  add-ons and the recording Helper unchanged for this release.

## 0.1.2 — 2026-10-07

- Link the npm package to its public source, documentation and issue tracker;
  add discovery keywords and installation/verification guidance in both languages.
- Include the domain vocabulary referenced by packaged developer documentation.
- Prepare verified release archives and checksums through `pack:release`, keeping
  the development publication guard and existing artifacts intact.

Backend and inference behavior, model weights, native add-ons and the public
ad-hoc signed Helper retain their qualified identities. Models are downloaded separately.
The supported target remains DSH 0.2.0-rc.2, Node.js 24 and Apple Silicon macOS.
