import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const HOME = process.env.USERPROFILE || '.';
const DIR = join(HOME, '.dsh-qqbot');
const COUNTER = join(DIR, 'refresh-counter.json');
const LAST = join(DIR, 'refresh-last.json');
const QUEUE = process.env.QQBOT_PROFILE_QUEUE || join(DIR, 'profile-refresh-queue.json');
const QUEUE_KEEP = 200;                                     

const every = () => {
    const v = Number(process.env.QQBOT_PROFILE_REFRESH_EVERY);
    return Number.isFinite(v) && v > 0 ? v : 120;
};
const cooldownMs = () => {
    const v = Number(process.env.QQBOT_PROFILE_REFRESH_HOURS);
    return (Number.isFinite(v) && v > 0 ? v : 6) * 3600_000;
};

function readJson(file, fallback) {
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

function enqueue(reason, extra = {}) {
    let box = readJson(QUEUE, { v: 1, items: [] });
    if (!box || typeof box !== 'object' || !Array.isArray(box.items)) box = { v: 1, items: [] };
    box.items.push({ at: Date.now(), atISO: new Date().toISOString(), reason, ...extra });
    if (box.items.length > QUEUE_KEEP) box.items = box.items.slice(-QUEUE_KEEP);
    mkdirSync(DIR, { recursive: true });
    writeFileSync(QUEUE, JSON.stringify(box, null, 2) + '\n', 'utf8');
    return box.items.length;
}

export function noteGroupMessageForRefresh(logger) {
    if (process.env.QQBOT_PROFILE_REFRESH === '0') return;
    try {
        const st = readJson(COUNTER, { n: 0 });
        st.n = Number(st.n || 0) + 1;
        const last = readJson(LAST, { at: 0 });
        const due = st.n >= every() && Date.now() - Number(last.at || 0) >= cooldownMs();
        mkdirSync(DIR, { recursive: true });
        if (!due) {
            writeFileSync(COUNTER, JSON.stringify(st), 'utf8');
            return;
        }
        st.n = 0;
        writeFileSync(COUNTER, JSON.stringify(st), 'utf8');
        writeFileSync(LAST, JSON.stringify({ at: Date.now(), atISO: new Date().toISOString() }), 'utf8');
        const depth = enqueue('trigger', { n: every() });
        logger?.info?.(`im-qqbot: 画像刷新已排队（队列 ${depth} 条，等 03:20 nightly 消费；不直接写档）`);
    } catch (e) {
        logger?.warn?.(`im-qqbot: 画像刷新排队失败 ${e?.message || e}`);
    }
}
