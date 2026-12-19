import { MsgType } from '@tencent-connect/qqbot-nodejs';
import { getCachedReplyIds, getReplyCacheState } from "./msgid-cache.js";
import { mentionLedgerFields } from "./mention.js";
import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { homedir } from "node:os";
import { guardOutbound, logSwallowed } from "./outbound-guard.mjs";

const SEND_LEDGER_FILE = () => process.env.QQBOT_SEND_LEDGER_FILE
    || join(process.env.USERPROFILE || homedir(), '.dsh-qqbot', 'send-ledger.jsonl');

function quoteMode() {
    return String(process.env.QQBOT_QUOTE_MODE ?? 'text').trim().toLowerCase() === 'markdown' ? 'markdown' : 'text';
}

const SEND_GATE = new Map();          
const SEND_GATE_MAX_KEYS = 500;       

function gateEnvMs(name, dflt, max) {
    const raw = process.env[name];
    if (raw === undefined || String(raw).trim() === '') return dflt;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return dflt;
    return Math.min(n, max);
}

export function sendIntervalMs() {
    return gateEnvMs('QQBOT_SEND_INTERVAL_MS', 3000, 600000);
}

export function sendLockWaitMs() {
    return gateEnvMs('QQBOT_SEND_INTERVAL_LOCK_WAIT_MS', 10000, 120000);
}

export function gateKeyOf(target) {
    const scope = String(target?.scope ?? '');
    const id = String(target?.targetId ?? target?.groupId ?? '');
    return scope + ':' + id;
}

export function gateStateOf(key) {
    let st = SEND_GATE.get(key);
    if (!st) {
        if (SEND_GATE.size >= SEND_GATE_MAX_KEYS) {
            const oldest = SEND_GATE.keys().next().value;
            if (oldest !== undefined) SEND_GATE.delete(oldest);
        }
        st = { lastAt: 0, tail: null };
        SEND_GATE.set(key, st);
    }
    return st;
}

export function planGateWait(state, now, minMs, continuation = false) {
    const min = Number(minMs);
    if (!(min > 0)) return 0;                       
    if (continuation === true) return 0;            
    const last = Number(state?.lastAt);
    if (!Number.isFinite(last) || last <= 0) return 0;   
    const t = Number(now);
    if (!Number.isFinite(t) || t < last) return 0;
    return Math.max(0, min - (t - last));
}

const gateSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, Math.max(0, Number(ms) || 0)); });

export async function acquireSendSlot(target, opts) {
    const key = gateKeyOf(target);
    const minMs = sendIntervalMs();
    const isGroup = String(target?.scope ?? '') === 'group';
    const continuation = opts?.continuation === true;
    const info = { key, on: minMs > 0 && isGroup, minMs, continuation, waitedMs: 0, lockWaitedMs: 0, release: () => { } };
    if (!info.on) return info;
    const st = gateStateOf(key);
    const prev = st.tail;
    let releaseLock = () => { };
    st.tail = new Promise((resolve) => { releaseLock = resolve; });
    if (prev) {
        const t0 = Date.now();
        const cap = sendLockWaitMs();
        if (cap > 0) await Promise.race([prev.catch(() => { }), gateSleep(cap)]);
        else await prev.catch(() => { });
        info.lockWaitedMs = Date.now() - t0;
    }
    const waitMs = planGateWait(st, Date.now(), minMs, continuation);
    if (waitMs > 0) await gateSleep(waitMs);
    info.waitedMs = waitMs;
    let released = false;
    info.release = () => {
        if (released) return;
        released = true;
        st.lastAt = Date.now();     
        releaseLock();
    };
    return info;
}

export function stripMarkdownForText(s) {
    let t = String(s ?? '');
    t = t.replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-zA-Z]*\n?/g, '').replace(/```/g, '')); 
    t = t.replace(/`([^`\n]+)`/g, '$1');            
    t = t.replace(/^\s{0,3}#{1,6}\s+/gm, '');       
    t = t.replace(/\*\*([^*\n]+)\*\*/g, '$1');      
    t = t.replace(/__([^_\n]+)__/g, '$1');          
    t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2');
    t = t.replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, '$1（$2）'); 
    t = t.replace(/^\s{0,3}>\s?/gm, '');            
    t = t.replace(/^\s{0,3}([-*_])(\s*\1){2,}\s*$/gm, ''); 
    return t.trim();
}

function isRefRejectedError(err) {
    const text = errCodeText(err) + ' ' + errText(err);
    return /message[_\s-]?reference|msg[_\s-]?ref|引用|quote/i.test(text);
}

function noteSend(rec) {
    if (String(process.env.QQBOT_SEND_LEDGER ?? '1') === '0') return;
    try {
        const content = String(rec.content ?? '');
        const atFields = mentionLedgerFields(content);
        const errCls = rec.err ? classifySendError(rec.err) : '';
        appendFileSync(SEND_LEDGER_FILE(), JSON.stringify({
            t: new Date().toISOString(),
            scope: rec.scope ?? null,
            targetId: rec.targetId ?? null,
            mode: rec.mode ?? null,
            kind: rec.kind ?? 'body',
            via: rec.via ?? null,
            ref: !!rec.ref,
            retried: !!rec.retried,
            ok: !!rec.ok,
            len: content.length,
            sha: createHash('sha256').update(content).digest('hex').slice(0, 12),
            head: content.slice(0, 60),
            at: atFields.at,
            tagMode: atFields.tagMode,
            quoteWhy: rec.quoteWhy ?? null,
            quoteMsgId: rec.quoteMsgId ?? null,
            ...(rec.gate ? { gate: rec.gate } : {}),
            ...(rec.degradeReason ? { degradeReason: String(rec.degradeReason) } : {}),
            ...(rec.degradeAgeMs !== undefined && Number.isFinite(Number(rec.degradeAgeMs)) ? { degradeAgeMs: Math.max(0, Math.round(Number(rec.degradeAgeMs))) } : {}),
            ...(rec.passiveAgeMs !== undefined && Number.isFinite(Number(rec.passiveAgeMs)) ? { passiveAgeMs: Math.max(0, Math.round(Number(rec.passiveAgeMs))) } : {}),
            ...(rec.passiveRefreshed === true ? { passiveRefreshed: true } : {}),
            ...(rec.err ? { err: errText(rec.err).slice(0, 160) } : {}),
            ...(errCls ? { errClass: errCls } : {}),
            ...(errCls === 'proactive-blocked' ? { hint: PROACTIVE_BLOCK_HINT } : {}),
            ...(rec.anchor ? { anchor: String(rec.anchor) } : {}),
        }) + '\n', 'utf8');
    } catch {  }
}

const DEGRADE_LOG = process.env.QQBOT_DEGRADE_LOG || 'D:/qqbot-data/QQ群数据/被动降级日志.jsonl';
const FEAR_LOG = process.env.QQBOT_FEAR_LOG || 'C:/Users/user/.dsh-qqbot/fear-events.jsonl';

function noteFear(kind, weight, detail) {
    if (process.env.QQBOT_FEAR_LOG === '0') return;
    try {
        appendFileSync(FEAR_LOG, JSON.stringify({
            ts: new Date().toISOString(),
            kind,
            weight,
            detail: detail ?? null,
        }) + '\n', 'utf8');
    } catch {  }
}

function noteDegrade(target, state, info = {}) {
    if (process.env.QQBOT_DEGRADE_LOG === '0') return;
    try {
        const reason = String(info.reason || 'no-candidate');
        const entries = Array.isArray(state?.entries) ? state.entries : [];
        const numOrNull = (v) => (v !== undefined && v !== null && Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
        appendFileSync(DEGRADE_LOG, JSON.stringify({
            at: new Date().toISOString(),
            scope: target?.scope ?? null,
            targetId: target?.targetId ?? null,
            reason,
            candidates: Number.isFinite(Number(info.candidates)) ? Number(info.candidates) : entries.filter((e) => e.usable).length,
            explicit: info.explicit === true,
            explicitAgeMs: numOrNull(info.explicitAgeMs),
            newestAgeMs: entries.length ? numOrNull(entries[0].ageMs) : null,
            ttlMs: Number.isFinite(Number(state?.ttlMs)) ? Number(state.ttlMs) : null,
            safetyMs: Number.isFinite(Number(state?.safetyMs)) ? Number(state.safetyMs) : null,
        }) + '\n', 'utf8');
        noteFear('degrade', 1, reason);
    } catch {  }
}

function tagSendError(err, tgt, extra = {}) {
    if (!err || typeof err !== 'object') return err;
    const put = (k, v) => { if (v === undefined) return; try { if (err[k] === undefined) err[k] = v; } catch {  } };
    if (tgt?.degradeReason) put('degradeReason', tgt.degradeReason);
    if (tgt?.degradeAgeMs !== undefined) put('degradeAgeMs', tgt.degradeAgeMs);
    for (const [k, v] of Object.entries(extra)) put(k, v);
    return err;
}

export function resolveReplyTarget(target, limiter, allowEvent, opts = {}) {
    if (target.forceProactive) {
        return { scope: target.scope, targetId: target.targetId };
    }
    const state = getReplyCacheState(target.scope, target.targetId, { now: opts?.now, safetyMs: opts?.safetyMs });
    const fresh = state.entries.filter((e) => e.usable); 
    const explicitMsgId = target.msgId;
    const seenExplicit = explicitMsgId !== undefined ? state.entries.find((e) => e.kind === 'msg' && e.id === explicitMsgId) : undefined;
    const candidates = fresh;
    for (const c of candidates) {
        if (c.kind === 'event' && !allowEvent)
            continue;
        if (limiter.checkLimit(c.id).allowed) {
            limiter.record(c.id);
            const isExplicit = c.kind === 'msg' && explicitMsgId !== undefined && c.id === explicitMsgId;
            const refreshed = c.kind === 'msg' && explicitMsgId !== undefined && c.id !== explicitMsgId;
            const chosen = { ...target, explicit: isExplicit, passiveAgeMs: c.ageMs };
            delete chosen.degradeReason;
            delete chosen.degradeAgeMs;
            if (refreshed) chosen.passiveRefreshed = true; else delete chosen.passiveRefreshed;
            if (c.kind === 'event') {
                return { ...chosen, msgId: undefined, eventId: c.id, explicit: false };
            }
            return { ...chosen, msgId: c.id, eventId: undefined };
        }
    }
    const freshPassiveCapable = candidates.filter((c) => c.kind === 'msg' || allowEvent);
    let reason = 'no-candidate';
    let ageMs = null;
    let explicitWentExpired = false;
    if (freshPassiveCapable.length > 0) {
        reason = 'limit-or-expired'; 
        ageMs = freshPassiveCapable[0].ageMs;
    } else if (fresh.some((c) => c.kind === 'event') && !allowEvent && explicitMsgId === undefined && target.eventId === undefined) {
        reason = 'event-only-but-disallowed';
        ageMs = fresh[0].ageMs;
    } else if (explicitMsgId !== undefined || target.eventId !== undefined || state.entries.length > 0) {
        reason = 'passive-expired';
        explicitWentExpired = explicitMsgId !== undefined;
        ageMs = seenExplicit ? seenExplicit.ageMs : (state.entries[0] ? state.entries[0].ageMs : null);
    }
    noteDegrade(target, state, {
        reason,
        candidates: freshPassiveCapable.length,
        explicit: explicitWentExpired,
        explicitAgeMs: ageMs,
    });
    const out = { ...target, msgId: undefined, eventId: undefined, degradeReason: reason };
    if (ageMs !== null && Number.isFinite(Number(ageMs))) out.degradeAgeMs = Math.max(0, Math.round(Number(ageMs)));
    return out;
}
function sendMarkdownOnce(bot, target, content, opts) {
    const kind = opts?.notice === true ? 'notice' : 'body';
    const gateField = opts?.__gate && typeof opts.__gate === 'object' ? { gate: opts.__gate } : {};
    const relayFields = {
        ...(target?.degradeReason ? { degradeReason: target.degradeReason } : {}),
        ...(target?.degradeAgeMs !== undefined && Number.isFinite(Number(target.degradeAgeMs)) ? { degradeAgeMs: Math.max(0, Math.round(Number(target.degradeAgeMs))) } : {}),
        ...(target?.passiveAgeMs !== undefined && Number.isFinite(Number(target.passiveAgeMs)) ? { passiveAgeMs: Math.max(0, Math.round(Number(target.passiveAgeMs))) } : {}),
        ...(target?.passiveRefreshed === true ? { passiveRefreshed: true } : {}),
    };
    if (target.eventId) {
        const evBase = { scope: target.scope, targetId: target.targetId, mode: 'event', kind, via: 'event', ref: false, quoteMsgId: null };
        return Promise.resolve(bot.send({
            target: { scope: target.scope, targetId: target.targetId, msgId: undefined },
            msgType: MsgType.MARKDOWN,
            markdown: { content },
            keyboard: opts?.keyboard,
            extra: { event_id: target.eventId },
        })).then((r) => {
            noteSend({ ...evBase, ...gateField, ...relayFields, retried: false, ok: true, content });
            return r;
        }, (e) => {
            noteSend({ ...evBase, ...gateField, ...relayFields, retried: false, ok: false, content, err: e });
            throw e;
        });
    }
    if (target.quoteMsgId && target.noQuote !== true && opts?.quote !== false && String(process.env.QQBOT_QUOTE ?? '1').trim() !== '0') {
        const mode = quoteMode();
        const hasAtTag = /<qqbot-at-user[\s>]/.test(String(content));
        const isText = mode === 'text' && !hasAtTag;
        const payloadContent = isText ? stripMarkdownForText(content) : content;
        const buildBody = (withRef) => (isText
            ? {
                msgType: MsgType.TEXT,
                content: payloadContent,
                keyboard: opts?.keyboard,
                ...(withRef ? { messageReference: { message_id: target.quoteMsgId } } : {}),
            }
            : {
                msgType: MsgType.MARKDOWN,
                markdown: { content },
                keyboard: opts?.keyboard,
                ...(withRef ? { messageReference: { message_id: target.quoteMsgId } } : {}),
            });
        const base = { target: { scope: target.scope, targetId: target.targetId, msgId: target.msgId } };
        const sendOnce = (withRef, retried) => bot
            .send({ ...base, ...buildBody(withRef) })
            .then((r) => {
                noteSend({ scope: target.scope, targetId: target.targetId, mode, kind, via: 'quote', ref: withRef, retried, ok: true, content: payloadContent, quoteMsgId: target.quoteMsgId ?? null, ...gateField, ...relayFields });
                return r;
            }, (e) => {
                noteSend({ scope: target.scope, targetId: target.targetId, mode, kind, via: 'quote', ref: withRef, retried, ok: false, content: payloadContent, err: e, quoteMsgId: target.quoteMsgId ?? null, ...gateField, ...relayFields });
                throw e;
            });
        return sendOnce(true, false).catch((err) => {
            if (!isRefRejectedError(err)) throw err;
            return sendOnce(false, true);
        });
    }
    const plainBase = { scope: target.scope, targetId: target.targetId, mode: 'markdown', kind, via: 'plain', ref: false, quoteMsgId: target.quoteMsgId ?? null, ...relayFields };
    return Promise.resolve(bot.sendMarkdown(target, content, opts)).then((r) => {
        noteSend({ ...plainBase, ...gateField, ...relayFields, retried: false, ok: true, content });
        return r;
    }, (e) => {
        noteSend({ ...plainBase, ...gateField, ...relayFields, retried: false, ok: false, content, err: e });
        throw e;
    });
}

const EXPIRED_CODES = new Set(['40034005', '304103', '40034128']);
const EXPIRED_TEXT_RE = /(msg_?id|消息\s*id|消息ID|被动回复|event_id)[^。;；]{0,16}(过期|失效|超时|超限|不能回复|已用完)|\bexpired\b/i;

function errCodeText(err) {
    if (!err || typeof err !== 'object') return '';
    for (const k of ['code', 'errCode', 'err_code', 'errcode', 'status', 'httpStatus', 'bizCode']) {
        const v = err[k];
        if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
    }
    return '';
}
function errText(err) {
    if (!err) return '';
    if (typeof err === 'string') return err;
    const parts = [err.message, err.msg, err.err_msg, err.errMsg]
        .filter((x) => x !== undefined && x !== null && String(x).trim() !== '');
    let extra = '';
    try { extra = JSON.stringify(err.response?.data ?? err.data ?? null) || ''; } catch { extra = ''; }
    return parts.map(String).join(' | ') + (extra && extra !== 'null' ? ' | ' + extra : '');
}
export function isExpiredReplyError(err) {
    const code = errCodeText(err);
    if (EXPIRED_CODES.has(code)) return true;
    const text = code + ' ' + errText(err);
    for (const c of EXPIRED_CODES) if (text.includes(c)) return true;
    return EXPIRED_TEXT_RE.test(text);
}
export const PROACTIVE_BLOCK_HINT = '配置问题（不重试）：请群主在群机器人资料卡中打开「机器人主动在群聊内发言」开关；打开前该群主动消息发不出去。';
export const TIMEOUT_HINT = '发送超时未确认送达（可能已发出）：不自动重试以免重复；请核对群消息或 send-ledger 该行。';
const PROACTIVE_BLOCK_RE = /主动消息需要|主动在群聊内(?:发言)?|机器人主动.*开关/;
const FORMAT_LIKE_RE = /请求协议解析失败|请求数据异常|系统繁忙|协议|invalid|malformed|4003400|400\b/i;
export function classifySendError(err) {
    const text = errText(err);
    if (PROACTIVE_BLOCK_RE.test(text)) return 'proactive-blocked';
    if (/\[qqbot-api-timeout\]|qqbot-api-timeout/.test(text)) return 'timeout-ambiguous';
    if (isExpiredReplyError(err)) return 'expired';
    if (FORMAT_LIKE_RE.test(text + ' ' + errCodeText(err))) return 'format-like';
    return 'other';
}
export function sendErrorHint(kind) {
    if (kind === 'proactive-blocked') return PROACTIVE_BLOCK_HINT;
    if (kind === 'timeout-ambiguous') return TIMEOUT_HINT;
    return '';
}

function noteExpiredRetry(target, err) {
    if (process.env.QQBOT_DEGRADE_LOG === '0') return;
    try {
        appendFileSync(DEGRADE_LOG, JSON.stringify({
            at: new Date().toISOString(),
            scope: target?.scope ?? null,
            targetId: target?.targetId ?? null,
            reason: 'expired-retry',
            hadMsgId: !!target?.msgId,
            hadEventId: !!target?.eventId,
            errCode: errCodeText(err) || null,
            errMsg: String(errText(err)).slice(0, 200),
        }) + '\n', 'utf8');
    } catch {  }
}

export async function sendResolvedMarkdown(bot, target, content, opts) {
    const notice = opts?.notice === true;
    if (!notice && String(process.env.QQBOT_SINGLE_GUARD ?? '1').trim() !== '0') {
        const gate = guardOutbound(content);
        if (gate.drop) {
            try {
                logSwallowed({
                    peerId: `${target?.scope ?? ''}:${target?.targetId ?? ''}`,
                    rule: gate.rule,
                    text: content,
                });
            }
            catch {  }
            return { ok: false, dropped: gate.rule };
        }
    }
    const tgt = notice ? { ...target, quoteMsgId: null } : target;
    let slot = null;
    if (!notice) {
        try { slot = await acquireSendSlot(tgt, opts); }
        catch { slot = null; }
    }
    const sendOpts = slot
        ? { ...(opts || {}), __gate: { on: slot.on, minMs: slot.minMs, waitedMs: slot.waitedMs, lockWaitedMs: slot.lockWaitedMs, continuation: slot.continuation } }
        : opts;
    try {
        return await sendMarkdownOnce(bot, tgt, content, sendOpts);
    }
    catch (err) {
        const passive = !!(tgt?.msgId || tgt?.eventId);
        const errKind = classifySendError(err);
        if (!passive || !isExpiredReplyError(err)) {
            const proactiveBlocked = errKind === 'proactive-blocked';
            const formatLike = errKind === 'format-like';
            const canFallback = formatLike
                && !opts?.__plainFallback
                && String(process.env.QQBOT_PLAIN_FALLBACK ?? '1').trim() !== '0';
            if (canFallback) {
                const plain = toPlainText(content);
                if (plain) {
                    try {
                        return await sendPlainFallback(bot, tgt, plain, opts);
                    } catch {  }
                }
            }
            throw tagSendError(err, tgt, {
                proactiveBlocked,
                errClass: errKind,
                ...(proactiveBlocked || errKind === 'timeout-ambiguous' ? { actionHint: sendErrorHint(errKind) } : {}),
            });
        }
        noteExpiredRetry(tgt, err);
        const retryTgt = { ...tgt, msgId: undefined, eventId: undefined };
        try {
            return await sendMarkdownOnce(bot, retryTgt, content, sendOpts);
        } catch (err2) {
            const k2 = classifySendError(err2);
            throw tagSendError(err2, tgt, {
                proactiveBlocked: k2 === 'proactive-blocked',
                errClass: k2,
                ...(k2 === 'proactive-blocked' || k2 === 'timeout-ambiguous' ? { actionHint: sendErrorHint(k2) } : {}),
            });
        }
    }
    finally {
        try { slot?.release?.(); } catch {  }
    }
}

function toPlainText(content) {
    return String(content ?? '')
        .replace(/<qqbot-at-user[^>]*\/?>/gi, '')
        .replace(/<qqbot-at-everyone[^>]*\/?>/gi, '')
        .replace(/<qqbot-[^>]*\/?>/gi, '')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/`([^`]*)`/g, '$1')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function sendPlainFallback(bot, target, body, opts) {
    const kind = opts?.notice === true ? 'notice' : 'body';
    const base = {
        scope: target?.scope ?? null,
        targetId: target?.targetId ?? null,
        mode: 'text',
        kind,
        via: 'plain-fallback',
        ref: false,
        quoteMsgId: null,
        anchor: target?.eventId ? 'event' : (target?.msgId ? 'msg' : 'none'),
        ...(opts?.__gate ? { gate: { ...opts.__gate } } : {}),
        ...(target?.degradeReason ? { degradeReason: target.degradeReason } : {}),
        ...(target?.degradeAgeMs !== undefined && Number.isFinite(Number(target.degradeAgeMs)) ? { degradeAgeMs: Math.max(0, Math.round(Number(target.degradeAgeMs))) } : {}),
        ...(target?.passiveRefreshed === true ? { passiveRefreshed: true } : {}),
    };
    return Promise.resolve(bot.sendText(target, body)).then((r) => {
        noteSend({ ...base, retried: true, ok: true, content: body });
        return r;
    }, (e) => {
        noteSend({ ...base, retried: true, ok: false, content: body, err: e });
        throw e;
    });
}

export function sendNoticeText(bot, target, content) {
    const body = String(content ?? '');
    const base = {
        scope: target?.scope ?? null,
        targetId: target?.targetId ?? null,
        mode: 'text',
        kind: 'notice',
        via: 'notice-text',
        ref: false,
        quoteMsgId: null,
    };
    return Promise.resolve(bot.sendText(target, body)).then((r) => {
        noteSend({ ...base, retried: false, ok: true, content: body });
        return r;
    }, (e) => {
        noteSend({ ...base, retried: false, ok: false, content: body, err: e });
        throw e;
    });
}
//# sourceMappingURL=reply-target.js.map
