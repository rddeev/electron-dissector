(() => {
  const LIMIT = 300;
  const LOG_CAP = 500;

  if (typeof window.__traceStop === "function") {
    console.error("trace ja ativo - chame window.__traceStop() antes de reiniciar");
    return null;
  }

  const preview = (value) => {
    let text;
    try {
      text = JSON.stringify(value);
    } catch (e) {
      text = String(value);
    }
    if (text === undefined) text = String(value);
    if (text.length > LIMIT) text = text.slice(0, LIMIT) + "...";
    return text;
  };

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

  const isDispatcher = (v) => {
    try {
      return (
        !!v &&
        (typeof v === "object" || typeof v === "function") &&
        typeof v.dispatch === "function" &&
        typeof v.subscribe === "function" &&
        typeof v.unsubscribe === "function"
      );
    } catch (e) {
      return false;
    }
  };

  const findDispatcher = () => {
    for (const id of Object.keys(wpRequire.c)) {
      const mod = wpRequire.c[id];
      const exp = mod && mod.exports;
      if (!exp) continue;
      if (isDispatcher(exp)) return { module: id, key: null, value: exp };
      const stack = [{ value: exp, key: null }];
      let guard = 0;
      while (stack.length > 0 && guard < 60) {
        guard += 1;
        const cur = stack.pop();
        let keys;
        try {
          keys = Object.keys(cur.value);
        } catch (e) {
          continue;
        }
        for (const key of keys) {
          let child;
          try {
            child = cur.value[key];
          } catch (e) {
            continue;
          }
          if (isDispatcher(child)) return { module: id, key, value: child };
          if (child && (typeof child === "object" || typeof child === "function") && stack.length < 40) {
            stack.push({ value: child, key });
          }
        }
      }
    }
    return null;
  };

  const found = findDispatcher();
  if (!found) {
    console.error("dispatcher nao encontrado no cache de modulos de " + chunkName);
    return null;
  }

  const target = found.value;
  const ownBefore = Object.prototype.hasOwnProperty.call(target, "dispatch");
  const original = target.dispatch;
  const counts = {};
  const state = { total: 0, logged: 0, truncated: false, startedAt: new Date().toISOString() };

  target.dispatch = function (...args) {
    const action = args[0];
    let type = "?";
    try {
      type = action && action.type !== undefined ? String(action.type) : preview(action);
    } catch (e) {
      type = "<tipo ilegivel>";
    }
    counts[type] = (counts[type] || 0) + 1;
    state.total += 1;
    if (state.logged < LOG_CAP) {
      state.logged += 1;
      console.log("DISPATCH " + type + " " + preview(action));
    } else {
      state.truncated = true;
    }
    return original.apply(this, args);
  };

  window.__traceStop = () => {
    if (ownBefore) target.dispatch = original;
    else delete target.dispatch;
    delete window.__traceStop;
    const byType = Object.keys(counts)
      .map((type) => ({ type, count: counts[type] }))
      .sort((a, b) => b.count - a.count);
    const summary = {
      module: found.module,
      exportKey: found.key,
      startedAt: state.startedAt,
      stoppedAt: new Date().toISOString(),
      total: state.total,
      logged: state.logged,
      truncated: state.truncated,
      byType
    };
    console.log(JSON.stringify(summary, null, 2));
    return summary;
  };

  console.log(
    "rastreando dispatch em " +
      chunkName +
      " module=" +
      found.module +
      (found.key ? " key=" + found.key : "") +
      " - window.__traceStop() encerra"
  );
  return { module: found.module, key: found.key, stop: window.__traceStop };
})();
