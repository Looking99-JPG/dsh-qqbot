const STOP = new Set(['这个', '那个', '就是', '不是', '可以', '什么', '怎么', '然后', '现在', '他们', '你们', '我们', '一个', '没有', '还是', '已经', '自己', '时候']);

const HINT = '\n（提醒：当前这句和上一轮话题无关 —— 只回当前这句，别续旧话题、别把话头甩给上一轮的人。）';

function tokens(text) {
    const s = String(text ?? '');
    const out = new Set();
    for (const m of s.matchAll(/[A-Za-z0-9_.]{2,}/g)) out.add(m[0].toLowerCase());
    const cjk = s.replace(/[^\u4e00-\u9fa5]/g, ' ');
    for (const seg of cjk.split(/\s+/)) {
        for (let i = 0; i + 1 < seg.length; i++) {
            const g = seg.slice(i, i + 2);
            if (!STOP.has(g)) out.add(g);
        }
    }
    return out;
}

function overlap(a, b) {
    if (a.size === 0 || b.size === 0) return 0;
    let hit = 0;
    for (const t of a) if (b.has(t)) hit++;
    return hit / Math.min(a.size, b.size);
}

export function topicHint(opts = {}) {
    if (process.env.QQBOT_TOPIC_GUARD === '0') return { drift: false, note: '', ratio: 0 };
    const cur = String(opts.currentText ?? '').trim();
    const last = String(opts.lastSay ?? '').trim();
    const now = Number(opts.now ?? Date.now());
    const at = Number(opts.lastSayAt ?? 0);
    if (cur.replace(/\s+/g, '').length <= 6) return { drift: false, note: '', ratio: 0 };
    if (!last) return { drift: false, note: '', ratio: 0 };
    if (at && now - at < 120000) return { drift: false, note: '', ratio: 0 };
    const ratio = overlap(tokens(cur), tokens(last));
    const drift = ratio < 0.12;
    return { drift, note: drift ? HINT : '', ratio };
}
