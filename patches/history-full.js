import { existsSync, readFileSync, statSync } from 'node:fs';

const ATTEND = () => process.env.QQBOT_ATTEND_FILE || 'D:/qqbot-data/QQ群数据/出勤.jsonl';
const TAIL_BYTES = 512 * 1024;

const num = (v, d) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : d;
};

export function fullHistoryEnabled() {
    return String(process.env.QQBOT_HISTORY_FULL ?? '1').trim() !== '0';
}

function tailText(f, bytes = TAIL_BYTES) {
    try {
        if (!existsSync(f)) return '';
        const size = statSync(f).size;
        if (size <= bytes) return readFileSync(f, 'utf8');
        const buf = readFileSync(f);
        const s = buf.subarray(size - bytes).toString('utf8');
        const i = s.indexOf('\n');
        return i >= 0 ? s.slice(i + 1) : s;
    } catch { return ''; }
}

const clip = (t, n) => {
    const a = Array.from(String(t ?? ''));
    return a.length <= n ? a.join('') : a.slice(0, n).join('') + '…';
};

export function fullHistory(peerId, opt = {}) {
    if (!fullHistoryEnabled()) return [];
    const want = String(peerId ?? '').replace(/^group:/, '').trim();
    if (!want) return [];
    const now = Number(opt.now) || Date.now();
    const minutes = num(opt.minutes ?? process.env.QQBOT_HISTORY_FULL_MIN, 10);
    const maxChars = num(opt.maxChars ?? process.env.QQBOT_HISTORY_FULL_CHARS, 2400);
    const itemChars = num(opt.itemChars ?? process.env.QQBOT_HISTORY_FULL_ITEM, 160);
    const since = now - minutes * 60 * 1000;

    const text = tailText(ATTEND());
    if (!text) return [];

    const rows = [];
    for (const line of text.split('\n')) {
        const s = line.trim();
        if (!s) continue;
        let r;
        try { r = JSON.parse(s); } catch { continue; }
        if (r?.scope !== 'group') continue;
        if (String(r.peerId ?? '') !== want) continue;
        const t = Date.parse(r.t);
        if (!Number.isFinite(t) || t < since || t > now + 60 * 1000) continue;
        const body = String(r.text ?? '').replace(/<@[^>]{1,64}>/g, ' ').replace(/\s+/g, ' ').trim();
        if (!body) continue;
        rows.push({ t, senderId: String(r.senderId ?? ''), senderName: String(r.nick ?? '群友'), content: body, mixed: r.mixed === true });
    }
    if (!rows.length) return [];
    rows.sort((a, b) => a.t - b.t);

    const MERGE_MS = 90 * 1000;
    const merged = [];
    for (const r of rows) {
        const last = merged[merged.length - 1];
        if (last && last.senderId === r.senderId && !r.mixed && !last.mixed && r.t - last.t <= MERGE_MS) {
            last.content = last.content + ' / ' + r.content;
            last.mixed = last.mixed || r.mixed;
            last.t = r.t;
        } else {
            merged.push({ ...r });
        }
    }
    for (const m of merged) m.content = clip(m.content, itemChars);

    let total = 0;
    const keep = [];
    for (let i = merged.length - 1; i >= 0; i -= 1) {
        const c = merged[i].content.length;
        if (total + c > maxChars && keep.length > 0) break;
        total += c;
        keep.unshift(merged[i]);
    }
    return keep;
}

const ATTRIB_TIME_UNKNOWN = '--:--';
const SEG_MARK = /(^|\n| )〔([^〕\n]{1,32})〕/g;

function hhmm(t) {
    const n = Number(t);
    if (!Number.isFinite(n) || n <= 0) return ATTRIB_TIME_UNKNOWN;
    const d = new Date(n);
    if (!Number.isFinite(d.getTime())) return ATTRIB_TIME_UNKNOWN;
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const oneLine = (s) => String(s ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();

export function attribSegments(raw) {
    const text = String(raw ?? '');
    if (!text) return [];
    SEG_MARK.lastIndex = 0;   
    const marks = [];
    let m;
    while ((m = SEG_MARK.exec(text)) !== null) {
        marks.push({ start: m.index, end: m.index + m[0].length, name: String(m[2]).trim() || '群友' });
    }
    if (!marks.length) return [];
    const segs = [];
    if (marks[0].start > 0) {
        const pre = text.slice(0, marks[0].start).trim();
        if (pre) segs.push({ name: '群友', body: pre });   
    }
    for (let i = 0; i < marks.length; i += 1) {
        const stop = i + 1 < marks.length ? marks[i + 1].start : text.length;
        segs.push({ name: marks[i].name, body: text.slice(marks[i].end, stop).trim() });
    }
    return segs;
}

export function attribLines(row) {
    const t = hhmm(row?.t);
    const sid = String(row?.senderId ?? '').trim();
    const id8 = sid ? sid.slice(0, 8) : '';
    const nick = oneLine(row?.senderName).replace(/[〔〕]/g, '') || id8 || '群友';
    const body = String(row?.content ?? '');
    const segs = attribSegments(body);
    const tag = (name) => (id8 && name === nick ? `(#${id8})` : '');
    if (segs.length >= 2 && segs[0].name === nick) {
        return segs.map((s) => `[${t}]〔${s.name}〕${tag(s.name)} ${oneLine(s.body)}`.trimEnd());
    }
    if (segs.length === 1 && segs[0].name === nick) {
        return [`[${t}]〔${nick}〕${tag(nick)} ${oneLine(segs[0].body)}`.trimEnd()];
    }
    return [`[${t}]〔${nick}〕${tag(nick)} ${oneLine(body)}`.trimEnd()];
}

export function mixedHeadline(merged) {
    if (!Array.isArray(merged) || !merged.length) return '';
    const ids = new Set();
    const names = new Set();
    for (const s of merged) {
        const id = String(s?.senderId ?? '').trim();
        if (!id) continue;
        ids.add(id);
        const nm = oneLine(s?.senderName).replace(/[〔〕]/g, '');
        if (nm) names.add(nm);
    }
    const nameOnly = new Set();
    for (const s of merged) {
        if (String(s?.senderId ?? '').trim()) continue;
        const nm = oneLine(s?.senderName).replace(/[〔〕]/g, '');
        if (nm && !names.has(nm)) nameOnly.add(nm);
    }
    const n = ids.size + nameOnly.size;
    if (n < 2) return '';
    return `〔本回合含 ${n} 人多段 · 归属按〔昵称〕逐段〕`;
}

export function _reset() {  }
