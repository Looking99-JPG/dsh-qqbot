import { appendFileSync } from 'node:fs';
import { openState } from './state-store.js';
import { conflictDampForGate } from './conflict-dampen.mjs';

export const GATE_LOG_PATH = 'D:/qqbot-data/QQ群数据/发声闸日志.jsonl';
export const ON = (v) => !/^(0|off|false|no)$/i.test(String(v ?? '').trim());

export const DEFAULTS = {
    tail: 0.5,     
    base: 0.70,    
    slope: 0.15,   
};

const num = (k, d) => {
    const v = Number(process.env[k]);
    return Number.isFinite(v) ? v : d;
};

export function gateParams() {
    return {
        tail: num('QQBOT_SPEAK_GATE_TAIL', DEFAULTS.tail),
        base: num('QQBOT_SPEAK_GATE_BASE', DEFAULTS.base),
        slope: num('QQBOT_SPEAK_GATE_SLOPE', DEFAULTS.slope),
    };
}

export const WEIGHTS = {
    mentioned: 3.0,     
    spoke60: 2.6,       
    spoke180: 1.4,      
    spoke600: 0.5,      
    spokeLong: 0.55,    
    askMe: 1.2,         
    isQ: 0.8,           
    long: 0.9,          
    mid: 0.2,           
    echo: -0.7,         
    url: -0.9,          
    flood: -0.6,        
};

const lastSpokeAt = openState('speak-last');
export const LANE_CAP = 64;

export function normPeer(peerId) {
    return String(peerId ?? '').replace(/^(group|c2c):/i, '');
}

export function noteSpoke(peerId, now = Date.now()) {
    try {
        const k = normPeer(peerId);
        if (!k) return false;
        lastSpokeAt.set(k, now);
        if (lastSpokeAt.size > LANE_CAP) {
            const oldest = lastSpokeAt.keys()[0];
            lastSpokeAt.delete(oldest);
        }
        return true;
    } catch {
        return false;
    }
}

export function lastSpokeAge(peerId, now = Date.now()) {
    try {
        const t = lastSpokeAt.get(normPeer(peerId));
        return Number.isFinite(t) ? Math.max(0, now - t) : null;
    } catch {
        return null;
    }
}

export function resetSpokeLanes() {
    lastSpokeAt.clear();
}

export function isEchoText(text) {
    const t = String(text ?? '').trim();
    if (!t || t.length > 8) return false;
    return /^(哈|草|6|？|\?|嗯|行|好|啊|哦|这|我|你)[哈草嗯行好？?！!。~～\s]{0,6}$/.test(t);
}

export function isAskMe(text) {
    const t = String(text ?? '');
    return /(你|本鲸|机器人|大肥鱼|肥鱼|鲸)/.test(t)
        && /(吗|什么|怎么|多少|哪|谁|为什么|能不能|有没有|咋|是不是)/.test(t);
}

export function featurize(o = {}) {
    const text = String(o.text ?? '');
    const t = text.trim();
    const since = o.sinceSpokeMs === null || o.sinceSpokeMs === undefined ? null : Number(o.sinceSpokeMs);
    return {
        mentioned: o.mentioned === true,
        sinceSpokeMs: Number.isFinite(since) ? since : null,
        isQ: /[？?]\s*$/.test(t),
        askMe: isAskMe(t),
        echo: isEchoText(t),
        url: /https?:\/\//.test(t),
        len: t.length,
        volume: Number.isFinite(Number(o.volume)) ? Number(o.volume) : 0,
    };
}

export function scoreTurn(f) {
    const x = f ?? {};
    let s = 0;
    if (x.mentioned) s += WEIGHTS.mentioned;
    if (Number.isFinite(x.sinceSpokeMs)) {
        if (x.sinceSpokeMs < 60_000) s += WEIGHTS.spoke60;
        else if (x.sinceSpokeMs < 180_000) s += WEIGHTS.spoke180;
        else if (x.sinceSpokeMs < 600_000) s += WEIGHTS.spoke600;
        else if (x.sinceSpokeMs >= 1_800_000) s += WEIGHTS.spokeLong; 
    }
    if (x.askMe) s += WEIGHTS.askMe;
    if (x.isQ) s += WEIGHTS.isQ;
    const len = Number(x.len ?? 0);
    if (len > 20) s += WEIGHTS.long;
    else if (len > 6) s += WEIGHTS.mid;
    if (x.echo) s += WEIGHTS.echo;
    if (x.url) s += WEIGHTS.url;
    if (Number(x.volume ?? 0) >= 60) s += WEIGHTS.flood;
    return s;
}

export function admitProbability(score, params = gateParams()) {
    const s = Number(score);
    if (!Number.isFinite(s)) return 1;              
    if (s < params.tail) return 0;
    const p = params.base + params.slope * (s - params.tail);
    return Math.max(0, Math.min(1, p));
}

export function decideSpeak(o = {}) {
    const f = featurize(o);
    const score = scoreTurn(f);
    const params = gateParams();
    let p = admitProbability(score, params);
    const damp = o && o.damp && typeof o.damp === 'object' ? o.damp : null;
    const uw = Number.isFinite(Number(damp?.userWeight)) ? Math.max(0, Math.min(1, Number(damp.userWeight))) : 1;
    const gf = Number.isFinite(Number(damp?.groupFactor)) ? Math.max(0, Math.min(1, Number(damp.groupFactor))) : 1;
    let dampTag = '';
    let cold = false;
    if (damp) {
        if (f.mentioned) {
            if (damp.active === true) { cold = true; dampTag = ' conflict-cold'; }
        } else if (uw < 1 || gf < 1) {
            p = Math.max(0, Math.min(1, p * uw * gf));
            dampTag = ` conflict u=${uw.toFixed(2)} g=${gf.toFixed(2)}`;
        }
    }
    const dice = Number.isFinite(Number(o.dice)) ? Number(o.dice) : Math.random();
    let out;
    if (p <= 0) {
        out = { admit: false, score, p, dice, features: f, reason: `tail score<${params.tail}${dampTag}` };
    } else if (p >= 1) {
        out = { admit: true, score, p, dice, features: f, reason: `p=1${dampTag}` };
    } else {
        const admit = dice < p;
        out = { admit, score, p, dice, features: f, reason: (admit ? `hit p=${p.toFixed(2)}` : `dice>=${p.toFixed(2)}`) + dampTag };
    }
    if (cold) out.cold = true;
    return out;
}

export function logGate(row, path = process.env.QQBOT_SPEAK_GATE_LOG || GATE_LOG_PATH) {
    if (process.env.QQBOT_SPEAK_GATE_SELFTEST === '1') return null;
    const rec = {
        t: new Date().toISOString(),
        peerId: String(row?.peerId ?? ''),
        senderId: String(row?.senderId ?? ''),
        score: Number(row?.score ?? 0),
        p: Number(row?.p ?? 0),
        admit: row?.admit === true,
        reason: String(row?.reason ?? ''),
        feats: row?.features ?? {},
        text: String(row?.text ?? '').slice(0, 40),
    };
    if (row?.conflict !== undefined) rec.conflict = row.conflict;
    try { appendFileSync(path, JSON.stringify(rec) + '\n', 'utf8'); } catch {  }
    return rec;
}

export function shouldEnterModel(o = {}) {
    try {
        if (!ON(process.env.QQBOT_SPEAK_GATE ?? '1')) return { admit: true, info: { reason: 'gate-off' } };
        const args = o.sinceSpokeMs === undefined ? { ...o, sinceSpokeMs: lastSpokeAge(o.peerId) } : o;
        let damp = null;
        try {
            const nowMs = Number.isFinite(Number(o.now)) ? Number(o.now) : Date.now();
            damp = conflictDampForGate({ peerId: o.peerId, senderId: o.senderId, mentioned: args.mentioned === true, now: nowMs });
        } catch { damp = null; }
        const d = decideSpeak({ ...args, damp });
        const conflict = damp && (d.cold === true || damp.active === true || Number(damp.userWeight) < 1 || Number(damp.groupFactor) < 1)
            ? { cold: d.cold === true, active: damp.active === true, userWeight: Number(damp.userWeight ?? 1), groupFactor: Number(damp.groupFactor ?? 1) }
            : undefined;
        logGate({ ...d, peerId: o.peerId, senderId: o.senderId, text: o.text, conflict });
        return { admit: d.admit, info: d };
    } catch {
        return { admit: true, info: { reason: 'fail-open' } };
    }
}
