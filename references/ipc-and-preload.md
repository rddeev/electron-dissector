# Preload, contextBridge and IPC catalog

## The three surfaces

| Surface | Where it runs | What it exposes |
|---|---|---|
| main process | Node | `ipcMain.handle/on`, privileged APIs, filesystem, spawn |
| preload | isolated world with Node | `contextBridge.exposeInMainWorld(name, api)`, `ipcRenderer` |
| renderer page | browser world | whatever the exposed world contains; no Node when isolated |

With `contextIsolation: true` the preload is the entire attack and feature
surface of the page. With it disabled, the page shares the preload's
context and can reach `ipcRenderer` directly.

## Static catalog with `bundle_scan.js`

```bash
node scripts/bundle_scan.js <extracted-tree-or-file> --json > scan.json
```

The scan reports, per file and line:

- **ipc channels** - `ipcRenderer.send/sendSync/invoke` and
  `ipcMain.handle/on/once/handleOnce` with a literal first argument. The
  literal is the channel name; a computed first argument is reported as
  unresolved, never guessed.
- **exposed worlds** - `exposeInMainWorld("<name>", ...)` gives the exact
  global the page receives.
- **chunk globals** - `webpackChunk...` identifiers, which mark the
  renderer bundle and give the runtime entry point.
- **webPreferences flags** - `nodeIntegration`, `contextIsolation`,
  `sandbox`, `webSecurity` with their literal values.
- **endpoint domains** - absolute `http(s)://` hosts, deduplicated with
  occurrence counts.
- **native modules** - `.node` requires, which point at unpacked companions.

## Pairing rules

A channel is *paired* when the same literal appears on both an `ipcRenderer`
side and an `ipcMain` side. The scan makes pairing observed at the literal
level; that a particular user action triggers it remains inferred until a
runtime trace shows the message. Channels assembled from variables,
constants or template literals stay unresolved: report them as
"channel name not statically resolvable" and pursue them with
`trace_ipc.js` instead.

## Runtime catalog with `trace_ipc.js`

Paste into the target's DevTools console. It locates the `ipcRenderer`-
shaped object (either through `require("electron")` when Node integration
allows it, or by probing the webpack module cache for an exports object
with `send`, `invoke` and `on` functions), then wraps:

- `send`, `sendSync`, `invoke` - logs direction out, channel, argument
  preview.
- `on`, `once` - logs the channel being subscribed.
- `removeListener`, `removeAllListeners` - logs teardown.

`traceIpcStop()` restores every original in reverse order and prints the
summary. Channels seen at runtime that the static scan missed (computed
names, obfuscated literals) are the highest-value additions to the catalog:
record them with the file they were observed in if the scan can then locate
the literal.

## Reading the evidence

For each channel keep: name, sides observed (renderer/main), file:line per
side, runtime confirmation (timestamp of first observed crossing), and the
unknowns (payload schema until a crossing is captured, auth checks until the
main-side handler is read). Payload previews are truncated at 300
characters; a truncated preview is a limitation, not a complete payload.
