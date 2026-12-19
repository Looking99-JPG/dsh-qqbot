export function sanitizeLossless(value, seen = new WeakSet(), memo = new WeakMap()) {
  const t = typeof value;
  if (value === null) return null;
  if (t === 'undefined') return undefined;
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'number') return Number.isFinite(value) ? value : null;
  if (t === 'bigint') {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : value.toString();
  }
  if (t === 'function' || t === 'symbol') return undefined;
  if (t !== 'object') return undefined;

  if (seen.has(value)) return '[circular]';
  if (memo.has(value)) return memo.get(value);
  seen.add(value);

  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    const bytes = value.byteLength != null ? value.byteLength : null;
    return `[binary ${bytes == null ? '?' : bytes}B]`;
  }
  if (value instanceof Map) {
    const out = {};
    for (const [k, v] of value.entries()) {
      const s = sanitizeLossless(v, seen, memo);
      if (s !== undefined) out[String(k)] = s;
    }
    seen.delete(value);
    memo.set(value, out);
    return out;
  }
  if (value instanceof Set) {
    const arr = Array.from(value.values()).map((v) => { const s = sanitizeLossless(v, seen, memo); return s === undefined ? null : s; });
    seen.delete(value);
    memo.set(value, arr);
    return arr;
  }
  if (Array.isArray(value)) {
    const arr = value.map((v) => { const s = sanitizeLossless(v, seen, memo); return s === undefined ? null : s; });
    seen.delete(value);
    memo.set(value, arr);
    return arr;
  }
  const out = {};
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    let v;
    try { v = value[key]; } catch { continue; }
    const s = sanitizeLossless(v, seen, memo);
    if (s !== undefined) out[key] = s;
  }
  seen.delete(value);
  memo.set(value, out);
  return out;
}

export function sanitizeToolResult(value) {
  const s = sanitizeLossless(value);
  return s === undefined ? null : s;
}

export function assertLosslessJson(value) {
  let json;
  try { json = JSON.stringify(sanitizeToolResult(value)); } catch (e) { return { ok: false, problem: 'stringify-failed: ' + ((e && e.message) || e) }; }
  if (json === undefined) return { ok: false, problem: 'stringify-undefined' };
  const walk = (node, path) => {
    if (node == null) return null;
    const tt = typeof node;
    if (tt === 'number') return Number.isFinite(node) ? null : `non-finite at ${path}`;
    if (tt === 'bigint' || tt === 'undefined' || tt === 'function' || tt === 'symbol') return `bad ${tt} at ${path}`;
    if (Array.isArray(node)) { for (let i = 0; i < node.length; i++) { const p = walk(node[i], path + '[' + i + ']'); if (p) return p; } return null; }
    if (tt === 'object') { for (const k of Object.keys(node)) { const p = walk(node[k], path + '.' + k); if (p) return p; } return null; }
    return null;
  };
  const parsed = JSON.parse(json);
  const problem = walk(parsed, '$');
  return problem ? { ok: false, problem } : { ok: true, bytes: json.length };
}

export function registerSafe(tools, def) {
  const orig = def && def.execute;
  const wrapped = {
    ...def,
    execute: typeof orig === 'function'
      ? async (args, extra) => sanitizeToolResult(await orig(args, extra))
      : orig,
  };
  return tools.register(wrapped);
}