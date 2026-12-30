# Recovery ladder

Each rung names the observed failure, the check that proves it, and the next
move. Stop at the first rung that applies; do not retry an unchanged call.

## 1. Archive not found

**Observed:** path does not exist, or the install directory has no
`resources/app.asar`.

- Confirm the app's actual install root (`<app>/resources/`, or the
  per-version `app-<version>/resources/` layout Electron auto-updaters use).
- Discord-style updaters keep `app.asar` as a 219-byte bootstrapper and the
  real archive as `_app.asar`; list the directory and read both headers
  before assuming which one is the payload.
- If only an executable exists with no resources directory, the app may be
  packed differently (single-file, embedded archive). Record the executable
  SHA-256 and ask; do not guess the packing scheme.

## 2. Header parse rejected

**Observed:** `asar_inspect.js` exits 1 with a pickle, size or JSON error.

- A pickle value other than 4 means the file is not an ASAR (or is
  truncated). Check the first 8 bytes and the file size.
- `json length invalido` with plausible numbers means truncation: compare
  file size against the declared `8 + headerSize`.
- If the archive is fine but the reader is wrong for this file, capture the
  first 32 bytes and the declared sizes, and treat the layout question as
  open instead of forcing a parse.

## 3. Extraction offset garbage

**Observed:** extracted bytes do not parse as the expected type (JSON not
JSON, JS not text).

- Verify the entry has `size` and `offset` and is not `unpacked` or `link`.
- Re-derive the data base as `8 + headerSize` from this archive's own
  header rather than reusing a number from another archive.
- If offsets still produce garbage on a valid header, the archive uses a
  layout variant this reader does not know: stop, report the observed
  header fields, keep the archive SHA-256.

## 4. Chunk global missing in console

**Observed:** `dump_stores.js` or `trace_dispatcher.js` prints
`webpackChunk* nao encontrado`.

- Wrong window: DevTools may be attached to a different window (splash,
  popout, background). List contexts (`chrome://inspect`-style target list,
  or CDP `--list`) and paste in the renderer that owns the feature.
- The app may not be webpack (rollup/vite/esbuild emit different globals:
  `__vite__`, `webpackChunk` absent, `require` absent). Fall back to
  static reading of the extracted bundle, and to CDP for the runtime route.
- App fully loaded but global absent means the bundle uses another loader;
  scan the bundle for its runtime signature instead of retrying the paste.

## 5. Dispatcher or store not found

**Observed:** dump or trace prints `dispatcher nao encontrado` or a record
list without the kind you need.

- The export-key drifted and the method set changed: filter
  `window.__storeDump` by method name (`getQuest`, `getRunningGames`).
- The feature moved to another process (utility process, main). A renderer
  dump will never see it; switch to the main-process CDP route.
- If nothing matches, the build changed the subsystem itself: record the
  method sets you did find and treat the store as unknown for this build.

## 6. Trace shows nothing

**Observed:** wrapper installed, no `DISPATCH` lines during the reproduced
action.

- Wrong window: the action may be handled in another renderer or in main.
- Timing: the wrap must exist before the action. Re-paste, confirm the
  wrapper's own startup line printed, then act.
- The feature may not go through the wrapped function (direct store write,
  fetch, WebSocket). Widen one variable at a time; a second unchanged
  failing run means the route is wrong, not that the feature is absent.

## 7. Payload rejected by validation

**Observed:** `validate_payload.js` exits 1 with `errors`.

- Read the exact error: missing field, wrong type, or malformed JSON.
- A `warning` (exit 0) means the payload is structurally valid but deviates
  from the observed pattern; decide explicitly whether to proceed, and
  record the deviation in the ledger.
- Never weaken the validator to make a payload pass; fix the payload
  construction instead.

## 8. Inspect port never opens (CDP route)

**Observed:** `--inspect` passed, no port listens.

- Read the fuse first: `EnableNodeCliInspectArguments` off makes the flag a
  no-op by design.
- Port conflict or wrong host: use a loopback port and check the exact
  address the process reports.
- Fuse on, port still closed: capture the exact command line and the
  process's stderr; treat as unresolved rather than retrying variants.
