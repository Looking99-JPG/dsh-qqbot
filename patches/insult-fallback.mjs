import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const PROVIDER = process.env.QQBOT_INSULT_PROVIDER || 'deepseek-account';
const MODEL = process.env.QQBOT_INSULT_MODEL || 'deepseek-flash';
const LOG = process.env.QQBOT_INSULT_FALLBACK_FILE || join(homedir(), '.dsh-qqbot', 'insult-fallback.jsonl');
const MAX_PER_PEER_HOUR = Number(process.env.QQBOT_INSULT_FALLBACK_MAX ?? 8) || 8;
const TIMEOUT_MS = Number(process.env.QQBOT_INSULT_TIMEOUT_MS ?? 2500) || 2500;

const TARGET_RE = /(你|您|本鲸|机器人|大肥鱼|肥鱼|bot)/i;
const NEG_HINT_RE = /(不|没|差|菜|废|蠢|笨|傻|垃圾|水|就这|连.{0,6}都|还不如|答不|不会|不懂|没见过|没用|离谱|滚|闭嘴|呵呵|笑死)/;
const NOT_INSULT_RE = /(哈哈|hhh|笑死|乐子|绷不住|233|厉害|牛逼|强啊|靠谱|谢谢|辛苦|爱你|喜欢)/i;

const cache = new Map();        
const quota = new Map();        
let llmRef = null;              

export function bindLlm(llm) { llmRef = llm ?? null; }
export function unbindLlm() { llmRef = null; }

export function fallbackEnabled() {
    return String(process.env.QQBOT_INSULT_FALLBACK ?? '1').trim() !== '0';
}

export function insultFallbackGate({ text, wasMentioned = false, isOwner = false } = {}) {
    if (!fallbackEnabled()) return false;
    const t = String(text ?? '').trim();
    if (!t || t.length > 80) return false;
    if (isOwner) return false;
    if (NOT_INSULT_RE.test(t)) return false;
    if (!TARGET_RE.test(t)) return false;
    if (!NEG_HINT_RE.test(t)) return false;
    return wasMentioned === true || /(本鲸|机器人|大肥鱼|肥鱼)/.test(t);
}

function logRow(obj) {
    try { appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...obj }) + '\n', 'utf8'); } catch {  }
}

export async function classifyInsult({ text, peerId = '', senderId = '' } = {}) {
    const t = String(text ?? '').trim();
    if (!t) return false;
    if (cache.has(t)) return cache.get(t);

    const hour = `${peerId}|${new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 13)}`;
    const used = quota.get(hour) ?? 0;
    if (used >= MAX_PER_PEER_HOUR) { logRow({ ev: 'quota', peer: String(peerId).slice(-8) }); return false; }

    if (!llmRef) { logRow({ ev: 'no-llm', peer: String(peerId).slice(-8) }); return false; }
    quota.set(hour, used + 1);

    const prompt = '判断：下面这句话是不是在骂、贬低或嘲讽一个群里的聊天机器人。'
        + '只输出一个词：yes 或 no。不要解释。\n\n句子：' + t.slice(0, 80);
    let out = '';
    try {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
        try {
            const stream = llmRef.stream({
                provider: PROVIDER,
                model: MODEL,
                messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
                maxTokens: 8,
                temperature: 0,
                signal: ac.signal,
            });
            for await (const chunk of stream) {
                if (chunk?.type === 'text-delta') out += chunk.text;
                if (out.length > 16) break;
            }
        } finally { clearTimeout(timer); }
    } catch { out = ''; }

    const yes = /^\s*yes/i.test(out);
    if (cache.size > 300) cache.clear();
    cache.set(t, yes);
    logRow({ ev: 'judged', peer: String(peerId).slice(-8), who: String(senderId).slice(-8), yes, raw: out.slice(0, 16) });
    return yes;
}

export function _reset() { cache.clear(); quota.clear(); }
