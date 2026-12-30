(() => {
  const METHOD_CAP = 16;
  const PRINT_CAP = 80;

  const chunkName =
    typeof window.webpackChunkdiscord_app !== "undefined"
      ? "webpackChunkdiscord_app"
      : Object.keys(window).find((k) => k.indexOf("webpackChunk") === 0);

  if (!chunkName) {
    console.error("webpackChunk* nao encontrado neste contexto - abra o DevTools do renderer certo");
    return null;
  }

  const chunk = window[chunkName];
  const wpRequire = chunk.push([[Symbol()], {}, (r) => r]);
  chunk.pop();

  if (!wpRequire || typeof wpRequire.c !== "object") {
    console.error("require do webpack sem cache de modulos - formato inesperado em " + chunkName);
    return null;
  }

  const functionNames = (value, maxDepth) => {
    const names = new Set();
    let current = value;
    let depth = 0;
    while (current && current !== Object.prototype && depth < maxDepth) {
      let props;
      try {
        props = Object.getOwnPropertyNames(current);
      } catch (e) {
        break;
      }
      for (const name of props) {
        if (name === "constructor") continue;
        let fn;
        try {
          fn = Object.getOwnPropertyDescriptor(current, name);
        } catch (e) {
          continue;
        }
        if (fn && typeof fn.value === "function") names.add(name);
      }
      current = Object.getPrototypeOf(current);
      depth += 1;
    }
    return Array.from(names).sort();
  };

  const classify = (methods, isClass) => {
    if (isClass) return "class";
    const set = new Set(methods);
    if (set.has("dispatch") && set.has("subscribe")) return "dispatcher";
    if (set.has("addChangeListener") || set.has("removeChangeListener")) return "store";
    if (set.has("get") && set.has("post")) return "api";
    if (methods.some((m) => m.indexOf("get") === 0)) return "store-like";
    if (methods.length > 0) return "service";
    return "object";
  };

  const records = [];
  const errors = [];
  const ids = Object.keys(wpRequire.c);

  for (const id of ids) {
    const mod = wpRequire.c[id];
    const exp = mod && mod.exports;
    if (!exp) continue;
    const push = (key, value, isClass) => {
      const methods = functionNames(isClass ? value.prototype : value, isClass ? 2 : 4).slice(0, METHOD_CAP);
      records.push({ module: id, key, kind: classify(methods, isClass), methods });
    };
    try {
      if (typeof exp === "function") {
        push(null, exp, true);
        continue;
      }
      if (typeof exp !== "object") continue;
      for (const key of Object.keys(exp)) {
        let value;
        try {
          value = exp[key];
        } catch (e) {
          errors.push(id + "#" + key + ": getter lancou " + e.name);
          continue;
        }
        if (typeof value === "function") {
          const protoMethods = functionNames(value.prototype, 2);
          push(key, value, protoMethods.length > 0);
        } else if (value && typeof value === "object") {
          push(key, value, false);
        }
      }
    } catch (e) {
      errors.push(id + ": " + e.name + " " + e.message);
    }
  }

  const byKind = {};
  for (const record of records) byKind[record.kind] = (byKind[record.kind] || 0) + 1;

  window.__storeDump = records;

  console.log(
    "chunk=" +
      chunkName +
      " modulos=" +
      ids.length +
      " records=" +
      records.length +
      " erros=" +
      errors.length
  );
  console.log(JSON.stringify(byKind));
  const interesting = records.filter((r) => r.kind !== "object" && r.kind !== "service");
  const printable = interesting.length > 0 ? interesting : records;
  for (const record of printable.slice(0, PRINT_CAP)) {
    console.log(
      record.module +
        (record.key ? "#" + record.key : "") +
        " [" +
        record.kind +
        "] " +
        record.methods.join(", ")
    );
  }
  if (printable.length > PRINT_CAP) {
    console.log("... " + (printable.length - PRINT_CAP) + " mais em window.__storeDump");
  }
  for (const err of errors.slice(0, 10)) console.log("[erro] " + err);
  return { modules: ids.length, records: records.length, byKind, dump: window.__storeDump };
})();
