const USAGE = [
  "uso: node scripts/validate_payload.js --kind <video-progress|heartbeat|generic> --body <json> [--target <segundos>] [--strict]",
  "      node scripts/validate_payload.js --self-test",
  "",
  "Valida o payload de telemetria antes de injetar no app alvo.",
  "",
  "  --kind     tipo do payload",
  "  --body     objeto JSON do corpo",
  "  --target   duracao alvo da quest em segundos (so video-progress)",
  "  --strict   promove warnings para erro",
  "  --self-test roda os fixtures embutidos",
  "",
  "exit 0 = payload plausivel, 1 = payload invalido, 2 = uso incorreto"
].join("\n");

const STREAM_KEY_RE = /^(call|guild):[0-9]{15,25}:[0-9]{1,10}$/;

function parseArgs(argv) {
  const args = { kind: null, body: null, target: null, strict: false, selfTest: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--self-test") args.selfTest = true;
    else if (a === "--strict") args.strict = true;
    else if (a === "--kind") {
      if (i + 1 >= argv.length) return null;
      args.kind = argv[++i];
    } else if (a === "--body") {
      if (i + 1 >= argv.length) return null;
      args.body = argv[++i];
    } else if (a === "--target") {
      if (i + 1 >= argv.length) return null;
      const n = Number(argv[++i]);
      if (!Number.isFinite(n) || n <= 0) return null;
      args.target = n;
    } else {
      return null;
    }
  }
  return args;
}

function validateVideoProgress(body, target) {
  const errors = [];
  const warnings = [];
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    errors.push("body deve ser um objeto JSON");
    return { errors, warnings };
  }
  const keys = Object.keys(body);
  if (!("timestamp" in body)) errors.push("timestamp ausente");
  else if (typeof body.timestamp !== "number" || !Number.isFinite(body.timestamp)) errors.push("timestamp deve ser numero finito");
  else if (body.timestamp < 0) errors.push("timestamp negativo: " + body.timestamp);
  else if (target !== null && body.timestamp > target * 1000) {
    warnings.push("timestamp " + body.timestamp + "ms acima do alvo " + target + "s - o cliente original trava no alvo");
  }
  const unexpected = keys.filter((k) => k !== "timestamp");
  if (unexpected.length > 0) warnings.push("campos extras: " + unexpected.join(", "));
  return { errors, warnings };
}

function validateHeartbeat(body) {
  const errors = [];
  const warnings = [];
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    errors.push("body deve ser um objeto JSON");
    return { errors, warnings };
  }
  if (!("stream_key" in body)) errors.push("stream_key ausente");
  else if (typeof body.stream_key !== "string") errors.push("stream_key deve ser string");
  else if (body.stream_key.length === 0) errors.push("stream_key vazio");
  else if (!STREAM_KEY_RE.test(body.stream_key)) {
    warnings.push("stream_key fora do padrao observado call|guild:<snowflake>:<n>: " + body.stream_key);
  }
  if (!("terminal" in body)) errors.push("terminal ausente");
  else if (typeof body.terminal !== "boolean") errors.push("terminal deve ser boolean");
  const unexpected = Object.keys(body).filter((k) => k !== "stream_key" && k !== "terminal");
  if (unexpected.length > 0) warnings.push("campos extras: " + unexpected.join(", "));
  return { errors, warnings };
}

function validateGeneric(body) {
  const errors = [];
  const warnings = [];
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    errors.push("body deve ser um objeto JSON");
  }
  return { errors, warnings };
}

function validate(kind, rawBody, target, strict) {
  let body;
  try {
    body = JSON.parse(rawBody);
  } catch (e) {
    return { errors: ["body nao e JSON valido: " + e.message], warnings: [] };
  }
  if (kind === "video-progress") return validateVideoProgress(body, target);
  if (kind === "heartbeat") return validateHeartbeat(body);
  if (kind === "generic") return validateGeneric(body);
  return null;
}

function runSelfTest() {
  const cases = [
    { name: "video-progress valido", kind: "video-progress", body: '{"timestamp":5000}', target: null, expect: "ok" },
    { name: "video-progress no limite", kind: "video-progress", body: '{"timestamp":60000}', target: 60, expect: "ok" },
    { name: "video-progress acima do alvo", kind: "video-progress", body: '{"timestamp":999999}', target: 60, expect: "warn" },
    { name: "video-progress timestamp string", kind: "video-progress", body: '{"timestamp":"5000"}', target: null, expect: "fail" },
    { name: "video-progress timestamp negativo", kind: "video-progress", body: '{"timestamp":-1}', target: null, expect: "fail" },
    { name: "heartbeat valido", kind: "heartbeat", body: '{"stream_key":"call:123456789012345678:1","terminal":false}', target: null, expect: "ok" },
    { name: "heartbeat terminal ausente", kind: "heartbeat", body: '{"stream_key":"call:123456789012345678:1"}', target: null, expect: "fail" },
    { name: "heartbeat stream_key curto", kind: "heartbeat", body: '{"stream_key":"call:123:1","terminal":false}', target: null, expect: "warn" },
    { name: "heartbeat stream_key lixo", kind: "heartbeat", body: '{"stream_key":"abc","terminal":false}', target: null, expect: "warn" },
    { name: "body nao objeto", kind: "generic", body: "[1,2,3]", target: null, expect: "fail" }
  ];
  let failed = 0;
  for (const c of cases) {
    const result = validate(c.kind, c.body, c.target, false);
    let got;
    if (!result) got = "usage";
    else if (result.errors.length > 0) got = "fail";
    else if (result.warnings.length > 0) got = "warn";
    else got = "ok";
    const pass = got === c.expect;
    if (!pass) failed += 1;
    console.log((pass ? "pass" : "FAIL") + "  " + c.name + " -> " + got + " (esperado " + c.expect + ")");
    if (!pass && result) {
      for (const e of result.errors) console.log("    erro: " + e);
      for (const w of result.warnings) console.log("    warning: " + w);
    }
  }
  console.log(cases.length - failed + "/" + cases.length + " casos OK");
  return failed === 0 ? 0 : 1;
}

function main(argv) {
  const args = parseArgs(argv);
  if (!args || args.help) {
    console.log(USAGE);
    return args ? 0 : 2;
  }
  if (args.selfTest) return runSelfTest();
  if (!args.kind || args.body === null) {
    console.error(USAGE);
    return 2;
  }
  if (args.kind !== "video-progress" && args.kind !== "heartbeat" && args.kind !== "generic") {
    console.error("kind desconhecido: " + args.kind);
    console.error(USAGE);
    return 2;
  }
  if (args.target !== null && args.kind !== "video-progress") {
    console.error("--target so se aplica a --kind video-progress");
    return 2;
  }
  const result = validate(args.kind, args.body, args.target, args.strict);
  const out = { kind: args.kind, strict: args.strict, errors: result.errors, warnings: result.warnings };
  if (args.strict && result.warnings.length > 0) {
    out.errors = result.errors.concat(result.warnings.map((w) => "strict: " + w));
    out.warnings = [];
  }
  console.log(JSON.stringify(out, null, 2));
  if (out.errors.length > 0) return 1;
  console.log("payload plausivel");
  return 0;
}

let exitCode;
try {
  exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error("erro: " + e.message);
  exitCode = 1;
}
process.exitCode = exitCode;
