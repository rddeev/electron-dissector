(() => {
  const preview = (value) => {
    let text;
    try {
      text = JSON.stringify(value);
    } catch (e) {
      text = String(value);
    }
    if (text === undefined) text = String(value);
    if (text.length > 300) text = text.slice(0, 300) + "...";
    return text;
  };

  const restored = [];
  const counts = {};
  const log = [];
  const limit = 500;

  const record = (label, channel, rest) => {
    const key = label + " " + channel;
    counts[key] = (counts[key] || 0) + 1;
    const line = key + " " + preview(rest);
    log.push(line);
    if (log.length > limit) log.shift();
    console.log(line);
  };

  const wrap = (obj, name, label) => {
    if (!obj || typeof obj[name] !== "function") return false;
    const hadOwn = Object.prototype.hasOwnProperty.call(obj, name);
    const original = obj[name];
    obj[name] = function (...args) {
      const channel = typeof args[0] === "string" ? args[0] : preview(args[0]);
      record(label, channel, args.slice(1));
      return original.apply(this, args);
    };
    restored.push({ obj, name, hadOwn, original });
    return true;
  };

  const candidates = [];

  if (typeof require === "function") {
    try {
      const electron = require("electron");
      if (electron && electron.ipcRenderer) candidates.push({ source: "require(electron)", ipc: electron.ipcRenderer });
    } catch (e) {
    }
  }

  if (typeof webpackChunkdiscord_app !== "undefined") {
    try {
      const wpRequire = webpackChunkdiscord_app.push([[Symbol()], {}, (r) => r]);
      webpackChunkdiscord_app.pop();
      for (const mod of Object.values(wpRequire.c)) {
        const exp = mod && mod.exports;
        if (!exp) continue;
        const leaves = typeof exp === "function" ? [exp] : Object.values(exp);
        for (const leaf of leaves) {
          if (
            leaf &&
            (typeof leaf === "object" || typeof leaf === "function") &&
            typeof leaf.send === "function" &&
            typeof leaf.invoke === "function" &&
            typeof leaf.on === "function"
          ) {
            candidates.push({ source: "webpack module cache", ipc: leaf });
          }
        }
      }
    } catch (e) {
    }
  }

  if (candidates.length === 0) {
    console.error("ipcRenderer nao encontrado - sem require(electron) e sem modulo ipc no cache webpack");
    return null;
  }

  const chosen = candidates[0];
  const methods = ["send", "sendSync", "invoke", "on", "once", "removeListener"];
  const wrapped = methods.filter((name) => wrap(chosen.ipc, name, name));
  if (wrapped.length === 0) {
    console.error("ipcRenderer encontrado mas nenhum metodo envolvido");
    return null;
  }

  const stop = () => {
    for (let i = restored.length - 1; i >= 0; i--) {
      const r = restored[i];
      if (r.hadOwn) r.obj[r.name] = r.original;
      else delete r.obj[r.name];
    }
    console.log(JSON.stringify({ source: chosen.source, wrapped, counts }, null, 2));
    if (window.traceIpcStop === stop) delete window.traceIpcStop;
    return counts;
  };

  window.traceIpcStop = stop;
  console.log("ipc rastreando via " + chosen.source + " (" + wrapped.join(", ") + ") - traceIpcStop() encerra");
  return { source: chosen.source, wrapped, counts, log, stop };
})();
