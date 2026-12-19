import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { LINES } from './persona.js';
import { openState } from './state-store.js';

const RING_MAX = 100;          
const why0 = (e) => (e instanceof Error ? e.message : String(e));


const num = (k, dflt) => {
    const v = Number(process.env[k]);
    return Number.isFinite(v) && v >= 0 ? v : dflt;
};
const cfg = () => ({
    enabled: process.env.QQBOT_FISH_RECALL !== '0',
    threshold: Math.max(2, num('QQBOT_FISH_THRESHOLD', 3)),
    windowMs: num('QQBOT_FISH_WINDOW_MS', 10 * 60 * 1000),
    cooldownMs: num('QQBOT_FISH_COOLDOWN_MS', 0),      
    dailyMax: num('QQBOT_FISH_DAILY_MAX', 0),          
    maxAgeMs: num('QQBOT_FISH_MAX_AGE_MS', 2 * 60 * 1000),
    words: (() => {
        try { return new RegExp(process.env.QQBOT_FISH_WORDS || '肥鱼', 'i'); } catch { return /肥鱼/i; }
    })(),
});


const rings = new Map();
const lastRecallAt = new Map();
const dailyCount = openState('fish-daily-count');
const lineIdx = new Map();

export function _reset() {
    rings.clear();
    lastRecallAt.clear();
    dailyCount.clear();
    lineIdx.clear();
}

export const FISH_LINES = LINES.fishRecallLines;
function nextLine(senderId) {
    const i = lineIdx.get(senderId) ?? 0;
    lineIdx.set(senderId, (i + 1) % FISH_LINES.length);
    return FISH_LINES[i];
}

export function _state() {
    return { groups: [...rings.entries()].map(([g, list]) => [g, list.length]), lastRecallAt: [...lastRecallAt], dailyCount: Object.entries(dailyCount.all()) };
}

const dayKey = (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();

function logFile() {
    return process.env.QQBOT_RECALL_LOG || join(homedir(), '.dsh-qqbot', 'recall-log.jsonl');
}

function writeLog(row) {
    try {
        const f = logFile();
        mkdirSync(dirname(f), { recursive: true });
        appendFileSync(f, JSON.stringify(row) + '\n', 'utf8');
    } catch {  }
}


let ownerCache = { key: '', ids: new Set() };

export function ownerIds() {
    const envRaw = String(process.env.QQBOT_OWNER_OPENID || '').trim();
    const roster = process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';
    let mtime = 0;
    try { mtime = statSync(roster).mtimeMs; } catch { mtime = 0; }
    const key = `${envRaw}|${roster}|${mtime}`;
    if (ownerCache.key === key) return ownerCache.ids;
    const ids = new Set();
    for (const x of envRaw.split(/[,;]\s*/)) if (/^[0-9A-Za-z_-]{6,64}$/.test(x)) ids.add(x);
    try {
        const j = JSON.parse(readFileSync(roster, 'utf8'));
        for (const [k, v] of Object.entries(j?.members ?? {})) {
            if (/主人/.test(String(v?.relation ?? ''))) ids.add(k);
        }
    } catch {  }
    ownerCache = { key, ids };
    return ids;
}


export async function noteGroupMessage(p = {}) {
    const c = cfg();
    const none = { action: 'none', why: '', count: 0, ok: false, line: '', skipTurn: false };
    try {
        if (!c.enabled) return { ...none, why: 'disabled' };
        const scope = String(p.scope ?? 'group');
        if (scope !== 'group') return { ...none, why: 'not-group' };     
        const groupId = String(p.groupId ?? '');
        const senderId = String(p.senderId ?? '');
        const msgId = String(p.msgId ?? '');
        const text = String(p.text ?? '');
        if (!groupId || !senderId) return { ...none, why: 'no-id' };
        const now = Number.isFinite(Number(p.now)) ? Number(p.now) : Date.now();
        const msgT = Number.isFinite(Number(p.t)) ? Number(p.t) : now;

        const ring = rings.get(groupId) ?? [];
        ring.push({ senderId, msgId, text, t: msgT });
        if (ring.length > RING_MAX) ring.splice(0, ring.length - RING_MAX);
        rings.set(groupId, ring);

        if (!c.words.test(text)) return none;
        const hits = ring.filter((r) => r.senderId === senderId && now - r.t <= c.windowMs && c.words.test(r.text));
        const count = hits.length;
        if (count < c.threshold) return { ...none, count, why: 'below-threshold' };

        const finish = (why, ok, line = '') => {
            writeLog({ t: nowIso(), senderId, msgId, text: text.slice(0, 120), why, count, ok, line });
            return { action: ok ? 'recalled' : 'skipped', why, count, ok, line, skipTurn: ok && !!line };
        };
        const clearHits = () => {
            const keep = (rings.get(groupId) ?? []).filter((r) => !(r.senderId === senderId && c.words.test(r.text) && now - r.t <= c.windowMs));
            rings.set(groupId, keep);
        };

        if (ownerIds().has(senderId)) return finish('owner-exempt', false);
        if (!msgId) return finish('no-msg-id', false);
        if (now - msgT > c.maxAgeMs) { clearHits(); return finish('too-old', false); }

        const last = lastRecallAt.get(senderId) ?? 0;
        if (c.cooldownMs > 0 && last > 0 && now - last < c.cooldownMs) { clearHits(); return finish('cooldown', false); }
        const dk = `${groupId}|${dayKey(now)}`;
        const used = dailyCount.get(dk) ?? 0;
        if (c.dailyMax > 0 && used >= c.dailyMax) { clearHits(); return finish('group-daily-cap', false); }

        let ok = false;
        let line = '';
        try {
            if (typeof p.bot?.recallMessage !== 'function') return finish('no-bot', false);
            await p.bot.recallMessage({ scope: 'group', targetId: groupId }, msgId);
            ok = true;
        } catch (e) {
            try { p.logger?.warn?.(`[fish] 撤回失败 ${why0(e)} msgId=${msgId}`); } catch {  }
            ok = false;
        }
        if (ok) {
            lastRecallAt.set(senderId, now);
            dailyCount.set(dk, used + 1);
            line = nextLine(senderId);
            try {
                const target = { scope: 'group', targetId: groupId, msgId };
                if (typeof p.bot?.sendMarkdown === 'function') await p.bot.sendMarkdown(target, line);
                else if (typeof p.bot?.sendText === 'function') await p.bot.sendText(target, line);
                else line = '';
            } catch (e) {
                line = '';
                try { p.logger?.warn?.(`[fish] 补话失败 ${why0(e)}（撤回已成功，本轮仍走模型）`); } catch {  }
            }
            try { p.logger?.info?.(`[fish] 撤回 ${senderId.slice(-8)} 第 ${count} 次「肥鱼」 msgId=${msgId}（今日本群 ${used + 1}${c.dailyMax > 0 ? '/' + c.dailyMax : '（不限）'}）：${line}`); } catch {  }
        }
        clearHits();
        return finish(ok ? 'fish-threshold' : 'recall-failed', ok, line);
    } catch (e) {
        try { p.logger?.warn?.(`[fish] 异常（已忽略）: ${e instanceof Error ? e.message : String(e)}`); } catch {  }
        return none;
    }
}
