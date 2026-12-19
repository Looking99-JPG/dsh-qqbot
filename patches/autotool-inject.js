import { appendFileSync } from 'node:fs';

const LOG = process.env.QQBOT_INJECTION_LOG || 'D:/qqbot-data/QQ群数据/injection-log.jsonl';
const WS = 'D:/qqbot-data';

export function autotoolEnabled() {
  return String(process.env.QQBOT_AUTOTOOL ?? '0') === '1';
}

const RE_QUERY = /(在哪|哪里|哪儿|怎么|如何|多少|几个|哪个|什么|啥|是不是|能不能|可不可以|有没有|值不值|值钱|出不出|掉率|爆率|价格|多少钱|面板|配卡|满级|解锁|获取|能不能交易|可交易)/;

export function shouldAutotool(text) {
  const t = String(text || '').trim();
  if (!t || t.length < 2) return false;
  if (!/[\u4e00-\u9fffA-Za-z]/.test(t)) return false;
  return RE_QUERY.test(t);
}

const ROW_FIELDS = ['name', 'zh', 'nameZh', 'type', 'kind', 'mr', 'totalDamage', 'dmg', 'crit', 'critMult', 'status', 'tradable', 'obtain'];

function renderRows(rows, max) {
  const pick = (row) => {
    const parts = [];
    for (const k of ROW_FIELDS) {
      const v = row && row[k];
      if (v === undefined || v === null || v === '' || typeof v === 'object') continue;
      parts.push(k === 'zh' || k === 'nameZh' ? String(v) : k + '=' + String(v));
    }
    return parts.join('｜');
  };
  const list = rows.slice(0, max).map(pick).filter(Boolean);
  const more = rows.length > max ? '（另 ' + (rows.length - max) + ' 条未列，要细节我再查）' : '';
  return list.join('\n') + (more ? '\n' + more : '');
}

export function renderComplex(hit, opts = {}) {
  if (!hit || !hit.complex) return '';
  const r = hit.result || {};
  const n = (v, d = 0) => (typeof v === 'number' ? Math.round(v * 10 ** d) / 10 ** d : '—');
  let body = '';
  if (hit.tool === 'qqbot_dps') {
    const w = r.weapon || {};
    const mods = (r.modsUsed || []).map((m) => m.zh || m.name).join('/') || '白板';
    body = (w.zh || w.name || hit.query) + '｜raw ' + n(r.dps && r.dps.raw) + ' / 护甲后 ' + n(r.dps && r.dps.afterArmor)
      + ' / 持续 ' + n(r.dps && r.dps.sustained) + '｜卡：' + mods
      + '｜护甲 ' + n(r.armor) + ' · ' + (r.faction || '无阵营') + (r.headshot ? ' · 爆头' : '');
  } else if (hit.tool === 'qqbot_stats') {
    const cap = r.capacity || {};
    body = (r.frame || hit.query) + '｜强度 ' + n(r.strength) + ' · 持续 ' + n(r.duration) + ' · 范围 ' + n(r.range)
      + ' · 效率 ' + n(r.efficiency) + '｜血 ' + n(r.health) + ' 盾 ' + n(r.shield) + ' 甲 ' + n(r.armor)
      + '｜容量已用 ' + n(cap.used) + '/' + n(cap.base);
  } else if (hit.tool === 'qqbot_riven') {
    const w = r.weapon || {};
    const p = r.profile || {};
    const k = r.pick || {};
    body = (w.zh || w.name || hit.query) + '｜档位：' + (p.label || '—')
      + (k.tier ? '｜建议：' + k.tier : '')
      + '｜优先：' + (p.best || []).slice(0, 3).join('/')
      + ((k.notes || p.notes) ? '｜' + String(k.notes && k.notes[0] || p.notes || '').slice(0, 40) : '')
      + (r.fresh ? '｜库时间 ' + ((String(r.fresh).match(/\d{4}-\d{2}-\d{2}/) || [''])[0] || '未知') : '');
  }
  if (!body) return '';
  const max = Number(opts.max ?? process.env.QQBOT_AUTOTOOL_MAX ?? 500);
  if (body.length > max) body = body.slice(0, max) + '…（截断）';
  return '〔自动算得·本机引擎·供参考〕' + hit.tool + ' 装配「' + (hit.query || '') + '」：\n' + body
    + '\n（装配口径：' + (hit.echo || '—') + '。这一行是宿主替你填的参数，**先照它对一遍，不对就别用这组数**；'
    + '引擎只算面板/单发，没算赋能与紫卡词条）';
}

export function renderHit(hit, opts = {}) {
  const max = Number(opts.max ?? process.env.QQBOT_AUTOTOOL_MAX ?? 500);
  if (!hit || !hit.tool) return '';
  const r = hit.result || {};
  let body = '';
  if (typeof r.text === 'string' && r.text.trim()) body = r.text.trim();
  else if (Array.isArray(r.rows) && r.rows.length) body = renderRows(r.rows, opts.maxRows ?? 2);
  if (!body) return ''; 
  if (body.length > max) body = body.slice(0, max) + '…（截断）';
  return '〔自动查得·库结果·供参考〕' + hit.tool + ' 查「' + hit.query + '」：\n' + body
    + '\n（这是本机库的返回，不是你的推断；库里有时间就照时间说，过期就说「库是 X 月的」）';
}

export async function autotoolLine({ text, peerId, scope, logger } = {}) {
  if (!autotoolEnabled()) return '';
  try {
    if (!shouldAutotool(text)) return '';
    const mod = await import('file:///' + WS + '/runtime/presets/qq-chat/autotool.mjs');
    let hit = await mod.routeComplex(text);
    if (!hit) hit = await mod.route(text);
    if (!hit) return '';
    const out = hit.complex ? renderComplex(hit) : renderHit(hit);
    if (!out) return '';
    try {
      appendFileSync(LOG, JSON.stringify({
        t: new Date().toISOString(), type: 'autotool', scope, peerId,
        len: out.length, tool: hit.tool, query: hit.query, total: hit.total,
        complex: !!hit.complex, args: hit.complex ? hit.args : undefined, head: out.slice(0, 40),
      }) + '\n');
    } catch {  }
    return out;
  } catch (e) {
    try { logger && logger.warn && logger.warn('autotool: ' + ((e && e.message) || e)); } catch { }
    return '';
  }
}

const isMain = process.argv[1] && /autotool-inject\.(js|mjs)$/.test(String(process.argv[1]).replace(/\\/g, '/'));
if (isMain) {
  process.env.QQBOT_AUTOTOOL = '1';
  const argv = process.argv.slice(2);
  if (argv.includes('--selftest')) {
    const g = [
      ['拼接器在哪儿出', true], ['征服面板多少', true], ['这破卡值不值', true],
      ['哈哈哈', false], ['【表情包】', false], ['今天几号', false], ['', false],
    ];
    let pass = 0, fail = 0;
    for (const [t, want] of g) { const got = shouldAutotool(t); const ok = got === want; console.log((ok ? '  ✅ ' : '  ❌ ') + JSON.stringify(t) + ' gate=' + got + '（期望 ' + want + '）'); ok ? pass++ : fail++; }
    const empty = renderHit(null); if (empty === '') pass++; else { fail++; console.log('  ❌ renderHit(null) 应为空串'); }
    const long = renderHit({ tool: 'qqbot_item', query: 'x', result: { text: 'A'.repeat(900) } }, { max: 100 });
    if (long.includes('（截断）') && long.length < 300) pass++; else { fail++; console.log('  ❌ 截断失效 len=' + long.length); }
    const cx = [
      ['征服配膛线分裂膛室打轰击者，爆头伤害多少', 'qqbot_dps', /raw \d+/],
      ['Hildryn 配盲怒，面板强度多少', 'qqbot_stats', /强度 \d+/],
      ['布拉玛紫卡洗什么词条好', 'qqbot_riven', /档位：/],
    ];
    const at = await import('file:///' + WS + '/runtime/presets/qq-chat/autotool.mjs');
    for (const [t, tool, re] of cx) {
      const h = await at.routeComplex(t);
      const out = h ? renderComplex(h) : '';
      const ok = !!(h && h.tool === tool && re.test(out) && out.includes('装配口径：'));
      console.log((ok ? '  ✅ ' : '  ❌ ') + t + ' → ' + (h ? h.tool : 'null') + ' len=' + out.length);
      ok ? pass++ : fail++;
    }
    console.log('小结：' + pass + '/' + (pass + fail) + ' 通过');
    process.exit(fail ? 4 : 0);
  }
  const i = argv.indexOf('--text');
  if (i < 0) { console.error('EXIT=2 需要 --text "…"'); process.exit(2); }
  const out = await autotoolLine({ text: argv[i + 1], peerId: 'cli', scope: 'cli' });
  console.log(out ? ('AUTOTOOL_INJECT len=' + out.length + '\n' + out) : 'AUTOTOOL_INJECT 空（未开或未命中）');
  console.log('EXIT=0');
}
