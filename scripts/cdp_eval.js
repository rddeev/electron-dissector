const http = require("http");

const USAGE = [
  "uso: node scripts/cdp_eval.js --port <porta> [--target <url|titulo>] (--list | --file <script.js> | --expr '<js>')",
  "",
  "Conecta no inspector CDP loopback de um processo Electron/Chrome ja iniciado",
  "com --inspect. Nao inicia, nao mata, nao modifica o alvo.",
  "",
  "  --list                 alvos em /json/list",
  "  --file <arquivo>       avalia o conteudo do arquivo no contexto principal",
  "  --expr '<javascript>'  avalia uma expressao",
  "",
  "exit 0 = avaliacao executada, 1 = conexao/avaliacao falhou, 2 = uso incorreto"
].join("\n");

function getJson(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: urlPath, timeout: 5000 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        if (res.statusCode !== 200) {
          reject(new Error("HTTP " + res.statusCode + " em " + urlPath));
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(new Error("resposta nao e JSON: " + e.message));
        }
      });
    });
    req.on("timeout", () => {
      req.destroy(new Error("timeout em " + urlPath));
    });
    req.on("error", reject);
  });
}

function evaluate(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error("timeout aguardando resposta do inspector"));
    }, 15000);
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
    });
    ws.addEventListener("message", (event) => {
      clearTimeout(timer);
      ws.close();
      let msg;
      try {
        msg = JSON.parse(typeof event.data === "string" ? event.data : event.data.toString());
      } catch (e) {
        reject(new Error("frame CDP nao parseia: " + e.message));
        return;
      }
      if (msg.id !== 1) return;
      if (msg.error) {
        reject(new Error("CDP error: " + JSON.stringify(msg.error)));
        return;
      }
      resolve(msg.result);
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("falha no websocket CDP"));
    });
  });
}

async function main(argv) {
  let port = null;
  let target = null;
  let list = false;
  let file = null;
  let expr = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") port = Number(argv[++i]);
    else if (a === "--target") target = argv[++i];
    else if (a === "--list") list = true;
    else if (a === "--file") file = argv[++i];
    else if (a === "--expr") expr = argv[++i];
    else if (a === "--help" || a === "-h") {
      console.log(USAGE);
      return 0;
    } else {
      console.error(USAGE);
      return 2;
    }
  }
  if (!Number.isFinite(port) || port <= 0 || port > 65535) {
    console.error(USAGE);
    return 2;
  }
  const noAction = list === false && file === null && expr === null;
  const tooManyActions = list === true && (file !== null || expr !== null);
  const bothEval = file !== null && expr !== null;
  if (noAction || tooManyActions || bothEval) {
    console.error(USAGE);
    return 2;
  }

  let targets;
  try {
    targets = await getJson(port, "/json/list");
  } catch (e) {
    console.error("erro: inspector indisponivel em 127.0.0.1:" + port + " - " + e.message);
    console.error("verifique o fuse EnableNodeCliInspectArguments e se --inspect foi passado no boot");
    return 1;
  }
  if (!Array.isArray(targets) || targets.length === 0) {
    console.error("erro: nenhum alvo em /json/list");
    return 1;
  }
  if (list) {
    console.log(JSON.stringify(targets.map((t) => ({ title: t.title, url: t.url, type: t.type, webSocketDebuggerUrl: t.webSocketDebuggerUrl })), null, 2));
    return 0;
  }

  let chosen = null;
  if (target) {
    chosen = targets.find((t) => (t.url && t.url.includes(target)) || (t.title && t.title.includes(target)));
  } else {
    chosen = targets.find((t) => t.type === "node") || targets[0];
  }
  if (!chosen || !chosen.webSocketDebuggerUrl) {
    console.error("erro: nenhum alvo combinou com " + (target || "<padrao>") + "; alvos: " + targets.map((t) => t.url || t.title).join(", "));
    return 1;
  }

  let expression = expr;
  if (file !== null) {
    const fs = require("fs");
    try {
      expression = fs.readFileSync(file, "utf8");
    } catch (e) {
      console.error("erro: nao li " + file + ": " + e.message);
      return 1;
    }
  }

  let result;
  try {
    result = await evaluate(chosen.webSocketDebuggerUrl, expression);
  } catch (e) {
    console.error("erro: " + e.message);
    return 1;
  }
  console.log(JSON.stringify({ target: { title: chosen.title, url: chosen.url }, result }, null, 2));
  if (result && result.exceptionDetails) return 1;
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    console.error("erro: " + e.message);
    process.exitCode = 1;
  }
);
