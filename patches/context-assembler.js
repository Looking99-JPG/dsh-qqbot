export const DEFAULT_MAX_CHARS = 700;
export const DEFAULT_K = 4;

export function assemble({ pinned = '', blocks = [], agentBody = '', broadcast, maxChars, k, ctx, now = Date.now(), fallbackText }) {
  const limit = Number(maxChars) > 0 ? Number(maxChars) : DEFAULT_MAX_CHARS;
  const topK = Number(k) > 0 ? Number(k) : DEFAULT_K;
  const live = (blocks || []).filter((b) => b && String(b.text ?? '').trim());

  let picked = [];
  let dropped = [];
  let chars = 0;
  let mode = 'fallback';
  let broadcastText = '';

  if (typeof broadcast === 'function') {
    try {
      const r = broadcast(live, { maxChars: limit, k: topK, ctx });
      if (r && typeof r.text === 'string') {
        mode = 'workspace';
        broadcastText = r.text;                       
        picked = Array.isArray(r.picked) ? r.picked : [];
        dropped = Array.isArray(r.dropped) ? r.dropped : [];
        chars = Number(r.chars) || r.text.length;
      }
    } catch { mode = 'fallback'; }                    
  }

  let optional = broadcastText;
  if (mode === 'fallback') {
    picked = live.map((b) => b.id);
    dropped = [];
    optional = typeof fallbackText === 'string' ? '' : live.map((b) => String(b.text)).join('');
    chars = optional.length;
  }

  const text = mode === 'fallback' && typeof fallbackText === 'string'
    ? String(fallbackText) + agentBody
    : pinned + optional + agentBody;

  return {
    text,
    stats: {
      at: now,
      mode,
      blocks: live.length,
      picked,
      dropped,
      chars,
      limit,
      k: topK,
      pinnedChars: String(pinned).length,
      bodyChars: String(agentBody).length,
      total: text.length,
    },
  };
}

export function formatStats(s) {
  return `[asm] mode=${s.mode} blocks=${s.blocks} 进=${s.picked.length}`
    + (s.dropped.length ? ` 让位=${s.dropped.join(',')}` : '')
    + ` 可选=${s.chars}/${s.limit}字 pinned=${s.pinnedChars} body=${s.bodyChars} 总=${s.total}`;
}
