import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const HOME = process.env.QQBOT_HOME_DIR || 'D:/qqbot-data/QQ群数据/鲸鱼娘的家';

const FILE = () => join(HOME, '他述', '对谁.md');
const CAP_LINES = 2;
const CAP_CHARS = 120;
const STAMPED = /^\[\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}\]/;

let cache = { key: '', at: 0, lines: [] };

function loadLines() {
    const p = FILE();
    try {
        const st = statSync(p);
        const key = `${p}|${st.mtimeMs}|${st.size}`;
        if (key === cache.key) return cache.lines;
        const lines = readFileSync(p, 'utf8')
            .split('\n')
            .map((x) => x.trim())
            .filter((x) => x && STAMPED.test(x));
        cache = { key, at: Date.now(), lines };
        return lines;
    } catch {
        cache = { key: '', at: Date.now(), lines: [] };
        return [];
    }
}

export function peerNoteLine({ senderId = '', nick = '' } = {}) {
    if (process.env.QQBOT_PEER_NOTE === '0') return '';
    const id = String(senderId ?? '').trim();
    const nm = String(nick ?? '').trim();
    if (!id && !nm) return '';
    const tail = id.slice(-8);
    const lines = loadLines();
    if (!lines.length) return '';
    const hit = lines.filter((x) => (tail && x.includes(tail)) || (nm.length >= 2 && x.includes(nm)));
    if (!hit.length) return '';
    const picked = [...new Set(hit)].slice(-CAP_LINES)
        .map((x) => (x.length > CAP_CHARS ? x.slice(0, CAP_CHARS) + '…' : x));
    return `〔她自己记的〕${picked.join(' ／ ')}\n`;
}

export function _reset() { cache = { key: '', at: 0, lines: [] }; }
