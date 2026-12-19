export function salience(item, ctx = {}) {
    const base = Number(item?.weight ?? 1) || 1;
    const text = String(item?.text ?? '');
    const now = String(ctx?.text ?? '');
    let bonus = 0;
    if (now && text) {
        const grams = new Set();
        const t = now.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
        for (let i = 0; i < t.length - 1; i += 1) grams.add(t.slice(i, i + 2));
        let hit = 0;
        for (const g of grams) if (text.includes(g)) hit += 1;
        bonus += Math.min(2, hit * 0.25);          
    }
    if (item?.senderMatched && String(item.senderMatched) === String(ctx?.senderId ?? '')) bonus += 1.5;
    return base + bonus;
}

export function broadcast(items = [], { maxChars = 700, k = 4, ctx = {} } = {}) {
    const list = (Array.isArray(items) ? items : [])
        .filter((x) => x && typeof x.text === 'string' && x.text)
        .map((x) => ({ ...x, _score: Number.isFinite(Number(x.score)) ? Number(x.score) : salience(x, ctx) }));
    const pinned = list.filter((x) => x.pin);
    const rest = list.filter((x) => !x.pin).sort((a, b) => b._score - a._score);

    const picked = [];
    let chars = pinned.reduce((a, x) => a + x.text.length, 0);
    for (const x of rest) {
        if (picked.length >= Math.max(1, k)) break;
        if (chars + x.text.length > maxChars) continue;   
        picked.push(x);
        chars += x.text.length;
    }
    const kept = [...pinned, ...picked];
    const dropped = rest.filter((x) => !picked.includes(x)).map((x) => x.id);
    return { text: kept.map((x) => x.text).join(''), picked: kept.map((x) => x.id), dropped, chars };
}

export function _selftest() {
    const results = [];
    const ok = (name, cond) => results.push({ name, ok: !!cond });
    const A = { id: 'pin1', text: '[人物]', pin: true };
    const B = { id: 'm1', text: '记忆A', weight: 1 };
    const C = { id: 'm2', text: '记忆B', weight: 1 };
    const r1 = broadcast([A, B, C], { maxChars: 100, k: 4 });
    ok('pin 永远进', r1.text.includes('[人物]'));
    ok('空输入不炸', broadcast([]).text === '');
    const r2 = broadcast([A, { id: 'big', text: 'x'.repeat(500), weight: 9 }], { maxChars: 100, k: 4 });
    ok('超预算的不进', !r2.text.includes('xxxxx'));
    const r3 = broadcast(
        [{ id: 'rel', text: '关于紫卡的事' }, { id: 'irr', text: '天气不错' }],
        { maxChars: 100, k: 1, ctx: { text: '紫卡怎么配' } },
    );
    ok('相关性优先', r3.picked.join(',') === 'rel');
    return { pass: results.filter((x) => x.ok).length, fail: results.filter((x) => !x.ok).length, results };
}
