const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const USAGE = [
  "uso: node scripts/asar_inspect.js <stat|list|extract> <arquivo.asar> [--out <dir>]",
  "",
  "  stat    resumo: header, contagens, package.json, sha256 do arquivo",
  "  list    entries: size, offset, flags, path",
  "  extract extrai o archive para <dir> (padrao: scratch/<nome-do-arquivo>)",
  "",
  "exit 0 = ok, 1 = leitura/parse falhou, 2 = uso incorreto"
].join("\n");

function fail(message) {
  console.error("asar_inspect: " + message);
  return 1;
}

function openArchive(filePath) {
  if (!fs.existsSync(filePath)) throw new Error("arquivo nao encontrado: " + filePath);
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) throw new Error("nao e arquivo: " + filePath);
  const fd = fs.openSync(filePath, "r");
  try {
    const head = Buffer.alloc(8);
    fs.readSync(fd, head, 0, 8, 0);
    const pickle = head.readUInt32LE(0);
    if (pickle !== 4) throw new Error("pickle invalido: " + pickle + " (esperado 4; nao e asar?)");
    const headerSize = head.readUInt32LE(4);
    if (headerSize < 8 || 8 + headerSize > stat.size) {
      throw new Error("header size invalido: " + headerSize + " (arquivo: " + stat.size + " bytes)");
    }
    const block = Buffer.alloc(headerSize);
    fs.readSync(fd, block, 0, headerSize, 8);
    const payloadSize = block.readUInt32LE(0);
    const jsonLength = block.readUInt32LE(4);
    if (jsonLength < 2 || jsonLength + 8 > headerSize || jsonLength > payloadSize) {
      throw new Error("json length invalido: " + jsonLength + " (payload " + payloadSize + ", header " + headerSize + ")");
    }
    const header = JSON.parse(block.toString("utf8", 8, 8 + jsonLength));
    if (!header || typeof header.files !== "object") throw new Error("header sem campo files");
    return {
      fd,
      filePath,
      fileSize: stat.size,
      dataBase: 8 + headerSize,
      headerSize,
      header
    };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

function walkFiles(header, callback) {
  const visit = (node, prefix) => {
    if (node.files) {
      for (const name of Object.keys(node.files)) {
        visit(node.files[name], prefix ? prefix + "/" + name : name);
      }
      return;
    }
    callback({
      path: prefix,
      size: node.size,
      offset: node.offset,
      unpacked: !!node.unpacked,
      link: node.link || null
    });
  };
  for (const name of Object.keys(header.files)) visit(header.files[name], name);
}

function readEntry(archive, entry) {
  if (entry.unpacked || entry.link) return null;
  const size = Number(entry.size);
  const offset = Number(entry.offset);
  if (!Number.isFinite(size) || !Number.isFinite(offset) || size < 0 || offset < 0) {
    throw new Error("entrada invalida: " + entry.path + " (size=" + entry.size + " offset=" + entry.offset + ")");
  }
  const start = archive.dataBase + offset;
  if (start + size > archive.fileSize) {
    throw new Error("entrada " + entry.path + " (" + start + ".." + (start + size) + ") excede o arquivo (" + archive.fileSize + " bytes)");
  }
  const buf = Buffer.alloc(size);
  if (size > 0) fs.readSync(archive.fd, buf, 0, size, start);
  return buf;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(1 << 20);
    for (;;) {
      const read = fs.readSync(fd, buf, 0, buf.length);
      if (read <= 0) break;
      hash.update(buf.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function findPackage(archive) {
  let found = null;
  walkFiles(archive.header, (entry) => {
    if (!found && entry.path === "package.json" && !entry.unpacked && !entry.link) found = entry;
  });
  if (!found) return null;
  const buf = readEntry(archive, found);
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch (e) {
    return { parseError: e.message };
  }
}

function cmdStat(archive) {
  let count = 0;
  let unpacked = 0;
  let links = 0;
  let logicalBytes = 0;
  walkFiles(archive.header, (entry) => {
    count += 1;
    if (entry.unpacked) unpacked += 1;
    if (entry.link) links += 1;
    const size = Number(entry.size);
    if (Number.isFinite(size)) logicalBytes += size;
  });
  const pkg = findPackage(archive);
  const out = {
    file: archive.filePath,
    fileBytes: archive.fileSize,
    headerBytes: archive.headerSize,
    dataBase: archive.dataBase,
    entries: count,
    unpacked,
    links,
    logicalBytes,
    sha256: sha256File(archive.filePath)
  };
  if (pkg) out.package = { name: pkg.name, version: pkg.version, main: pkg.main, description: pkg.description };
  console.log(JSON.stringify(out, null, 2));
  return 0;
}

function cmdList(archive) {
  const rows = [];
  walkFiles(archive.header, (entry) => rows.push(entry));
  rows.sort((a, b) => a.path.localeCompare(b.path));
  for (const entry of rows) {
    const flags = [entry.unpacked ? "unpacked" : "", entry.link ? "link->" + entry.link : ""].filter(Boolean).join(" ");
    const size = entry.size === undefined ? "-" : String(entry.size);
    const offset = entry.offset === undefined ? "-" : String(entry.offset);
    console.log(size.padStart(12) + "  " + offset.padStart(12) + "  " + (flags || "-").padEnd(20) + "  " + entry.path);
  }
  console.error("entries: " + rows.length);
  return 0;
}

function cmdExtract(archive, args) {
  let outDir = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out") {
      outDir = args[i + 1];
      i += 1;
    } else {
      return 2;
    }
  }
  if (!outDir) outDir = path.join("scratch", path.basename(archive.filePath).replace(/\.asar$/i, ""));
  const companion = archive.filePath + ".unpacked";
  const entries = [];
  walkFiles(archive.header, (entry) => entries.push(entry));
  let written = 0;
  let bytes = 0;
  let skipped = 0;
  const errors = [];
  for (const entry of entries) {
    const target = path.join(outDir, ...entry.path.split("/"));
    try {
      if (entry.link) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        try {
          fs.symlinkSync(entry.link, target);
          written += 1;
        } catch (e) {
          skipped += 1;
          errors.push(entry.path + ": symlink: " + e.code);
        }
        continue;
      }
      if (entry.unpacked) {
        const source = path.join(companion, ...entry.path.split("/"));
        if (!fs.existsSync(source)) {
          skipped += 1;
          errors.push(entry.path + ": unpacked ausente em " + companion);
          continue;
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
        written += 1;
        bytes += fs.statSync(target).size;
        continue;
      }
      const buf = readEntry(archive, entry);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buf);
      written += 1;
      bytes += buf.length;
    } catch (e) {
      skipped += 1;
      errors.push(entry.path + ": " + e.message);
    }
  }
  const out = { out: path.resolve(outDir), written, bytes, skipped, entries: entries.length };
  if (errors.length > 0) out.errors = errors;
  console.log(JSON.stringify(out, null, 2));
  return skipped > 0 && written === 0 ? 1 : 0;
}

function main(argv) {
  const command = argv[0];
  const filePath = argv[1];
  if (!command || !filePath || !["stat", "list", "extract"].includes(command)) {
    console.error(USAGE);
    return 2;
  }
  const archive = openArchive(filePath);
  try {
    if (command === "stat") return cmdStat(archive);
    if (command === "list") return cmdList(archive);
    return cmdExtract(archive, argv.slice(2));
  } finally {
    fs.closeSync(archive.fd);
  }
}

let exitCode;
try {
  exitCode = main(process.argv.slice(2));
} catch (e) {
  exitCode = fail(e.message);
}
process.exitCode = exitCode;
