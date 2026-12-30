const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const USAGE = [
  "uso: node scripts/bundle_scan.js <dir|file> [--json] [--out <arquivo>]",
  "",
  "Varre JavaScript empacotado e reporta, com arquivo:linha:",
  "  ipc-channel     ipcRenderer/ipcMain com literal de canal",
  "  world-expose    contextBridge.exposeInMainWorld com nome literal",
  "  chunk-global    identificador webpackChunk*",
  "  endpoint        dominio http(s) absoluto",
  "  webPreferences  flags nodeIntegration/contextIsolation/sandbox/webSecurity",
  "  native-module   require de arquivo .node",
  "",
  "exit 0 = ok, 1 = falha de leitura, 2 = uso incorreto"
].join("\n");

const PATTERNS = [
  {
    kind: "ipc-channel",
    regex: /\b(?:ipcRenderer|ipcMain)\s*\.\s*(?:send|sendSync|invoke|handle|handleOnce|on|once|removeHandler|removeListener)\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\\n])+)\1/g
  },
  {
    kind: "world-expose",
    regex: /\bcontextBridge\s*\.\s*exposeInMainWorld\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\\n])+)\1/g
  },
  {
    kind: "chunk-global",
    regex: /\bwebpackChunk[A-Za-z0-9_$]*/g
  },
  {
    kind: "endpoint",
    regex: /\bhttps?:\/\/([A-Za-z0-9.-]+\.[A-Za-z]{2,}(?::\d+)?)\b/g
  },
  {
    kind: "webPreferences",
    regex: /\b(?:nodeIntegration|contextIsolation|sandbox|webSecurity)\s*[:=]\s*(!0|!1|true|false)\b/g
  },
  {
    kind: "native-module",
    regex: /\brequire\s*\(\s*(['"`])[^'"`]+\.node\1\s*\)/g
  }
];

const JS_EXT = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".json", ".html"]);

function walk(root, files, errors) {
  let stat;
  try {
    stat = fs.statSync(root);
  } catch (e) {
    errors.push({ path: root, error: e.code || e.message });
    return;
  }
  if (stat.isFile()) {
    files.push(root);
    return;
  }
  let names;
  try {
    names = fs.readdirSync(root);
  } catch (e) {
    errors.push({ path: root, error: e.code || e.message });
    return;
  }
  for (const name of names) {
    if (name === "node_modules" || name === ".git") continue;
    walk(path.join(root, name), files, errors);
  }
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function scanFile(filePath, findings, errors) {
  let text;
  try {
    const buf = fs.readFileSync(filePath);
    const nullAt = buf.indexOf(0);
    if (nullAt !== -1 && nullAt < Math.min(buf.length, 4096)) {
      errors.push({ path: filePath, error: "binario (byte nulo no inicio) - fora do escopo" });
      return { bytes: 0, lines: 0 };
    }
    text = buf.toString("utf8");
  } catch (e) {
    errors.push({ path: filePath, error: e.code || e.message });
    return { bytes: 0, lines: 0 };
  }
  const rel = filePath;
  for (const { kind, regex } of PATTERNS) {
    regex.lastIndex = 0;
    let match;
    let perFile = 0;
    while ((match = regex.exec(text)) !== null) {
      if (perFile >= 500) break;
      perFile += 1;
      const value = match[2] !== undefined ? match[2] : match[1] !== undefined ? match[1] : match[0];
      findings.push({ kind, path: rel, line: lineOf(text, match.index), value });
      if (match[0].length === 0) regex.lastIndex += 1;
    }
  }
  return { bytes: Buffer.byteLength(text, "utf8"), lines: text.split("\n").length };
}

function main(argv) {
  let target = null;
  let asJson = false;
  let outPath = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--json") asJson = true;
    else if (argv[i] === "--out") {
      outPath = argv[i + 1];
      if (!outPath) return 2;
      i += 1;
    } else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log(USAGE);
      return 0;
    } else if (target === null) {
      target = argv[i];
    } else {
      return 2;
    }
  }
  if (!target) {
    console.error(USAGE);
    return 2;
  }
  const files = [];
  const errors = [];
  walk(target, files, errors);
  const findings = [];
  let bytes = 0;
  let lines = 0;
  let scanned = 0;
  for (const file of files) {
    if (!JS_EXT.has(path.extname(file).toLowerCase())) continue;
    const r = scanFile(file, findings, errors);
    bytes += r.bytes;
    lines += r.lines;
    scanned += 1;
  }
  const counts = {};
  for (const f of findings) counts[f.kind] = (counts[f.kind] || 0) + 1;
  const report = {
    target: path.resolve(target),
    scannedFiles: scanned,
    scannedBytes: bytes,
    scannedLines: lines,
    readErrors: errors,
    counts,
    findings
  };
  const json = JSON.stringify(report, null, 2);
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, json);
    console.log(JSON.stringify({ written: path.resolve(outPath), findings: findings.length, readErrors: errors.length, counts }));
  } else if (asJson) {
    console.log(json);
  } else {
    console.log("alvo: " + report.target);
    console.log("arquivos: " + scanned + "  bytes: " + bytes + "  erros de leitura: " + errors.length);
    for (const kind of Object.keys(counts)) console.log("  " + kind + ": " + counts[kind]);
    for (const f of findings.slice(0, 40)) console.log("  [" + f.kind + "] " + f.path + ":" + f.line + " " + f.value);
    if (findings.length > 40) console.log("  ... " + (findings.length - 40) + " demais (use --json)");
    for (const e of errors) console.log("  [erro] " + e.path + ": " + e.error);
  }
  return errors.length > 0 && findings.length === 0 ? 1 : 0;
}

let exitCode;
try {
  exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error("erro: " + e.message);
  exitCode = 1;
}
process.exitCode = exitCode;
