import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { MsgType } from '@tencent-connect/qqbot-nodejs';
import { classifyContentType, isVoiceContentType, } from "./attachment.js";
import { classifySessionError } from "../session/errors.js";
import { ARCHIVED_SESSION_NOTICE, SESSION_BUSY_NOTICE } from "../shared/session-notice.js";
import { markGroupHistoryConsumed } from "../features/history-store.js";
import { adaptTier, adaptiveHistoryLines, recentVolume, shouldSilence } from "../features/history-adapt.js";
import { LINES } from "./persona.js";
import { clipSafe, forwardDigest, forwardNestedOnly } from './inbound-preprocess.mjs';
export { forwardDigest, forwardNestedOnly } from './inbound-preprocess.mjs';
import { classifyThinkTier } from './inbound-think-tier.mjs';
export { classifyThinkTier } from './inbound-think-tier.mjs';
import { isEmptyMessage, buildQuotePart, buildUserMessage, renderMediaLine } from './inbound-message-format.mjs';
import { hostServiceOf, hostServicesOf } from './inbound-host-port.mjs';
import { publishGroupScope, armImageGuard, rememberWfSender, noteThinkFloor, noteInjectedText } from './inbound-runtime-state.mjs';
import { createTurnQueue, createBurstDebouncer, groupKeyOf } from './inbound-turn-queue.mjs';
import { sessionIdentityOf, agentOf, lastSayOf, noteMentionAt, noteThinkStart, noteHumanText, managerRecordPort, noteHumanInboundAt, waitForProactiveLease, beginHumanTurn, endHumanTurn } from './inbound-session-record.mjs';
import { applyC2cIdentity } from './inbound-c2c-mark.mjs';
import { prepareInboundContent } from './inbound-content-prep.mjs';
import { prepareQuotePlan } from './inbound-quote-plan.mjs';
import { runFishRecall } from './inbound-fish.mjs';
import { buildInboundBody } from './inbound-assemble.mjs';
import { deliverToAgent } from './inbound-delivery.mjs';
import { createDirectCommandDispatcher } from './inbound-command-dispatch.mjs';
import { evaluateContentGuard, resolveMention, decideQuoteNoQuote, classifyImageSignals, evaluateEntryGates, classifyVisualOnly } from './inbound-gates.mjs';
import { buildPinnedText, buildWorkspaceCandidates, buildWorkspaceOptions, workspaceEnabled, buildFallbackText, composeImageNote } from './inbound-injection.mjs';
import { captureForwardForensics, captureRawForensics } from './inbound-forensics.mjs';
import { createWelcomeService } from './inbound-welcome.mjs';
import { createSilentCapture } from './inbound-capture.mjs';
import { createMemoryRecall } from './inbound-recall.mjs';
import { createProfileContext } from './inbound-profile.mjs';
import { collectMood } from './inbound-mood.mjs';
import { collectInboundContext } from './inbound-fetch.mjs';
import { createBodyEmitter } from './inbound-emit.mjs';
import { evaluateGroupImageGuard } from './inbound-img-guard.mjs';
import { recordTurnAttendance, noteProfileRefresh } from './inbound-turn-record.mjs';
import { openTurnSession } from './inbound-session-open.mjs';
export { captureForwardForensics } from './inbound-forensics.mjs';
const directCommands = createDirectCommandDispatcher({ sendResolvedMarkdown, sendNoticeText, gamesOnFor });
const __bodyEmitter = createBodyEmitter({ loadWorkspace, workspaceEnabled, buildPinnedText, buildWorkspaceCandidates, buildWorkspaceOptions, buildFallbackText, scrubLoneSurrogates, appendPromptLog });
const ADAPT_ON = !/^(0|off|false|no)$/i.test(String(process.env.QQBOT_HISTORY_ADAPT ?? '').trim());
export function sessionFailureReply(err) {
    switch (classifySessionError(err)) {
        case 'session-archived':
            return ARCHIVED_SESSION_NOTICE;
        case 'session-busy':
            return SESSION_BUSY_NOTICE;
        default:
            return '⚠️ 这条消息没有处理成功，请稍后再发一次。\n'
                + '如果一直这样，可以在 DSH 里看看服务是否正常。';
    }
}
import { shouldReplyGroup, recordAttendance, markGroupReplied, noteImageMention, noteDirectReply, markTrigger } from "./local-pace.js";
import { profileLine, profileLinesForText } from "./profile-inject.js";
import { anchorLine, noteCalledBy } from "./peer-anchor.js";
import { autoRecallLine } from "../media/auto-recall.js";
import { appendPromptLog } from "./prompt-log.js";
import { onceFor as onceInject } from "./inject-once.js";
import { masterOpenid } from "../features/proactive.js";
import { clipTextSafe, homeBrief, HOME, scrubLoneSurrogates } from "../features/home-store.js";
import { join } from 'node:path';
import { loadJson as wfLoadJson } from 'file:///D:/qqbot-data/星际战甲数据/lib/wf-data.mjs';

const TERMS_FILE = process.env.QQBOT_WF_TERMS || 'D:/qqbot-data/星际战甲数据/术语表.json';
let __termsCache = { hits: 0, pairs: [], blocked: new Set() };
function termHintFor(text) {
    if (String(process.env.QQBOT_TERM_HINT ?? '1') === '0') return '';
    try {
        const useLib = TERMS_FILE === 'D:/qqbot-data/星际战甲数据/术语表.json';
        const j = useLib ? wfLoadJson('术语表.json', null) : JSON.parse(readFileSync(TERMS_FILE, 'utf8'));
        if (!j) return '';
        if (!__termsCache.pairs.length) {
            __termsCache = {
                pairs: Object.entries(j.index || {}).sort((a, b) => String(b[0]).length - String(a[0]).length),
                blocked: new Set(Array.isArray(j.blocked) ? j.blocked : []),
            };
        }
    } catch { return ''; }
    const s = String(text ?? '');
    if (!s) return '';
    const hits = []; const used = new Set();
    for (const [alias, canon] of __termsCache.pairs) {
        const a = String(alias);
        if (!a || a.length < 2 || used.has(canon) || __termsCache.blocked.has(a)) continue;
        const hit = /[A-Za-z]/.test(a) ? s.toLowerCase().includes(a.toLowerCase()) : s.includes(a);
        if (!hit) continue;
        hits.push(`${a}=${canon}`);
        used.add(canon);
        if (hits.length >= 3) break;
    }
    if (!hits.length) return '';
    const line = `〔术语〕${hits.join('｜')}`;
    return (line.length > 160 ? line.slice(0, 160) + '…' : line) + '\n';
}
import { updateMood, stateLine, bumpAnger } from "./mood.js";
import { insultFallbackGate, classifyInsult, bindLlm } from "./insult-fallback.mjs";
import { observeConflictMessage, noteSemanticConflict, handleConflictAdminCommand } from "./conflict-dampen.mjs";
import { selfAffectLine } from "./self-affect.js";
import { personaHint } from "./persona-hint.js";
import { jokeHint } from "./joke-hint.js";
import { desireHint } from "./desire-hint.js";
import { crossGroupBrief } from "./cross-group.js";
import { fullHistory, attribLines, mixedHeadline } from "./history-full.js";
import { echoHint } from "./echo-back.js";
import { traceInbound } from "./inbound-trace.js";
import { pendingQuestionHint } from "./pending-question.js";
import { wrapBot } from "./bot-timeout.js";
import { chooseQuoteTarget } from "./reply-quote.mjs";
import { resolveMentions, lookupNameId } from "./mention.js";
import { getCachedReplyIds } from "./msgid-cache.js";
import { sendResolvedMarkdown, sendNoticeText } from "./reply-target.js";
import { stage as stageMark, mark as stageNote } from "./turn-stages.mjs";
import { lexiconHint } from "./lexicon.js";
import { topicHint } from "./topic-gate.js";
import { joinHint } from "./join-hint.js";
import { styleExpLine } from "./style-exp.js";
import { prefsLine } from "./prefs.js";
import { directivesLine, wantsDirectives } from "./directives.js";
import { clockLine } from "./clock-inject.js";
import { homeGlanceLine } from "./home-glance.js";
import { groupRuleLine, isHomeGroup } from "./group-rules.js";
import { groupProfileBlock, dutyHint } from "./group-profile.js";
import { groupQqFor } from "./group-name.js";
import { peerNoteLine } from "./home-peer.js";
import { promiseLine } from "./promise-ledger.js";
import { routeHint } from "./route-hint.js";
import { guardKind } from "./guard.js";
import { shouldSuppressImageTurn, imagePersistenceAllowed, imgConvMinutes, inConversationWindow } from "./outbound-guard.mjs";
import { noteGroupMessageForRefresh } from "./profile-refresh-trigger.js";
import { inlineImageBlocks, noteRecentImage, extractImageSources, noImageHint, isImageAttachment, asksAboutImage } from "./image-inline.mjs";
import { gamesOnFor } from './group-features.js';
import { featureValue } from './group-features.js';
import { abstractHint, abstractLevel, abstractRule } from "./abstract.js";
import { readFileSync, writeFileSync, statSync, readdirSync, appendFileSync, mkdirSync } from 'node:fs';
import { appendFileSync as __ltAppend, statSync as __ltStat, renameSync as __ltRename, mkdirSync as __ltMkdir, unlinkSync as __ltUnlink } from 'node:fs';
import { join as __ltJoin, dirname as __ltDirname } from 'node:path';
const __LT_HOME = process.env.USERPROFILE || process.env.HOME || '.';
let __ltPathCache = '';
function __ltOn() {
    return String(process.env.QQBOT_LAYER_TRACE ?? '1').trim() !== '0';
}
function __ltMaxBytes() {
    const n = Number(String(process.env.QQBOT_LAYER_TRACE_MAX_BYTES ?? '').trim());
    return Number.isFinite(n) && n > 0 ? n : 5 * 1024 * 1024;
}
function __ltFile() {
    const raw = String(process.env.QQBOT_LAYER_TRACE_FILE ?? '').trim();
    if (raw) return raw;
    if (!__ltPathCache) __ltPathCache = __ltJoin(__LT_HOME, '.dsh-qqbot', 'layer-trace.jsonl');
    return __ltPathCache;
}
export function layerTrace(layer, peerId, verdict, extra) {
    try {
        if (!__ltOn()) return false;
        const p = __ltFile();
        try {
            if (__ltStat(p).size > __ltMaxBytes()) {
                const old = p + '.1';
                try { __ltRename(p, old); } catch { try { __ltUnlink(old); __ltRename(p, old); } catch { } }
            }
        } catch {  }
        const rec = {
            t: new Date().toISOString(),
            layer: String(layer ?? ''),
            peerId: String(peerId ?? '').slice(-12),
            verdict: String(verdict ?? '').replace(/\s+/g, ' ').trim().slice(0, 40),
            short: String((extra && extra.short) ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
        };
        if (extra && extra.scope) rec.scope = String(extra.scope);
        if (extra && typeof extra.isOwner === 'boolean') rec.isOwner = extra.isOwner;
        try { __ltMkdir(__ltDirname(p), { recursive: true }); } catch { }
        __ltAppend(p, JSON.stringify(rec) + '\n');
        return true;
    } catch { return false; }
}

let ownerCardCache = { mtime: 0, text: '' };
function ownerCardLine() {
    try {
        const p = `${process.env.USERPROFILE || '.'}/.dsh-qqbot/owner-card.md`;
        const st = statSync(p);
        if (st.mtimeMs !== ownerCardCache.mtime) {
            ownerCardCache = { mtime: st.mtimeMs, text: clipTextSafe(readFileSync(p, 'utf8').trim(), 600).text };
        }
        return ownerCardCache.text ? ownerCardCache.text + '\n' : '';
    } catch { return ''; }
}
const WELCOMED_FILE = 'D:/qqbot-data/QQ群数据/welcomed.json';
export const HISTORY_INJECT_LIMIT = 20;

const PROFILE_REPEAT_MS = Number(process.env.QQBOT_PROFILE_REPEAT_MS ?? 1800000);
const DEBOUNCE_MS = Number(process.env.QQBOT_DEBOUNCE_MS ?? 2500);

const __silentCapture = createSilentCapture();
async function maybeSilentCapture({ msg, scope, peerId, logger, why }) {
    return __silentCapture.run({ msg, scope, peerId, logger, why });
}
const lastProfileAt = new Map();

export { groupKeyOf };
const __turnQueue = createTurnQueue({ staleDrop: process.env.QQBOT_STALE_DROP === '1' });
export function _queueState() {
    return __turnQueue.state();
}
export function _queueReset() {
    __turnQueue.reset();
}
export function recordTurnStart(gid, record) {
    return __turnQueue.recordTurnStart(gid, record);
}
export function recordTurnEnd(gid) {
    return __turnQueue.recordTurnEnd(gid);
}
export function markStaleIfUnsent(gid, logger) {
    return __turnQueue.markStaleIfUnsent(gid, logger);
}
export function enqueueGroupTurn(gid, task, logger) {
    return __turnQueue.enqueue(gid, task, logger);
}
const __burstDebouncer = createBurstDebouncer({
    debounceMs: DEBOUNCE_MS,
    onFlush: (entry, merged) => {
        const __meta = entry.meta ?? {};
        const __ctx = entry.ctx;
        const __bmsg = __meta.msg ?? __ctx?.message ?? null;
        try { traceInbound({ ev: 'burst', scope: 'group', gid: __bmsg?.groupOpenid ?? __bmsg?.senderId, who: __bmsg?.senderId, n: merged.length, burst: entry.texts.length }); } catch {  }
        enqueueGroupTurn(groupKeyOf(__ctx?.message ?? __bmsg), () => stageMark('turnBody', () => runHumanInboundTurn(__ctx, __meta.manager, __meta.config, __meta.logger, merged || null, __meta.inputs), { peer: String(groupKeyOf(__ctx?.message ?? __bmsg)).slice(-8) }), __meta.logger)
            .catch((err) => __meta.logger.warn(`[debounce] 处理失败: ${err instanceof Error ? err.message : String(err)}`));
    },
});

export const CROSS_GROUP_ASK = /另一个群|老群|新群|别的群|全部群|两个群|跨群|他以前在哪个群/;
export function wantsCrossGroup(text) {
    return CROSS_GROUP_ASK.test(String(text ?? ''));
}

const __memoryRecall = createMemoryRecall();
async function memLine({ text, senderId, scope, peerId, logger }) {
    return __memoryRecall.recall({ text, senderId, scope, peerId, logger, crossGroup: false });
}


let fishMod = null;
let fishLoadTried = false;
async function maybeFishRecall({ bot, groupId, senderId, msgId, text, t, logger }) {
    try {
        if (!fishLoadTried) {
            fishLoadTried = true;
            for (const spec of ['./fish-recall.js', '../media/fish-recall.js']) {
                try { fishMod = await import(spec); break; } catch {  }
            }
            if (!fishMod) logger?.info?.('[fish] 模块不在（部署缺 fish-recall.js），恼羞成怒撤回关闭');
        }
        if (typeof fishMod?.noteGroupMessage !== 'function') return null;
        const r = await fishMod.noteGroupMessage({
            groupId, senderId, msgId, text, t, scope: 'group', now: Date.now(), bot, logger,
        });
        if (r?.action === 'recalled') logger?.info?.(`[fish] 已撤回 msgId=${msgId}（${r.why}/${r.count}）${r.line ? ' → ' + r.line : ''}`);
        return r ?? null;
    } catch (e) {
        try { logger?.warn?.('[fish] 撤回线异常（已忽略）: ' + (e instanceof Error ? e.message : String(e))); } catch {  }
        return null;
    }
}

let recallRingMod = null;
let recallRingTried = false;
async function maybeNoteRecall({ bot, scope, targetId, senderId, msgId, text, t, logger }) {
    try {
        if (!recallRingTried) {
            recallRingTried = true;
            for (const spec of ['./recall-ring.js', '../media/recall-ring.js']) {
                try { recallRingMod = await import(spec); break; } catch {  }
            }
            if (!recallRingMod) logger?.info?.('[recall] 撤回簿不在（部署缺 recall-ring.js）⇒ qqbot_recall 只能撤自己发的（outbound 那半边）');
        }
        recallRingMod?.setBot?.(bot);
        recallRingMod?.noteInbound?.({ scope, targetId, senderId, msgId, text, t });
    } catch {  }
}


const THINK_FLOORS = {
    build: Number(process.env.QQBOT_THINK_BUILD_MS ?? 0),
    compare: Number(process.env.QQBOT_THINK_COMPARE_MS ?? 0),
    recall: Number(process.env.QQBOT_THINK_RECALL_MS ?? 0),
    lookup: Number(process.env.QQBOT_THINK_LOOKUP_MS ?? 0),
    chat: Number(process.env.QQBOT_THINK_CHAT_MS ?? 0),
};
function onceFor(key, fn) {
    return onceInject(key, fn);
}


const __profileContext = createProfileContext({ onceFor, profileLine, anchorLine, noteCalledBy, profileLinesForText, peerNoteLine, promiseLine, appendFileSync });

const __welcomeService = createWelcomeService({ isHomeGroup, groupQqFor, LINES, sendResolvedMarkdown, sendNoticeText, readFileSync, writeFileSync, filePath: WELCOMED_FILE });
const QUOTE_RECENT = new Map();      
const QUOTE_RECENT_CAP = 20;
const QUOTE_PLANS = new Map();       
const QUOTE_PLAN_TTL = 10 * 60 * 1000;
const QUOTE_HOOKED = new WeakSet();  

function noteQuoteRecent(peerId, entry) {
    if (!peerId || !entry || !entry.msgId) return;
    let arr = QUOTE_RECENT.get(peerId);
    if (!arr) { arr = []; QUOTE_RECENT.set(peerId, arr); }
    arr.push(entry);
    if (arr.length > QUOTE_RECENT_CAP) arr.splice(0, arr.length - QUOTE_RECENT_CAP);
    if (QUOTE_RECENT.size > 200) {
        const oldest = QUOTE_RECENT.keys().next().value;
        QUOTE_RECENT.delete(oldest);
    }
}

function quoteRecentOf(peerId) {
    const arr = QUOTE_RECENT.get(peerId);
    return arr ? arr.slice() : [];
}

function noteQuoteWhy(target, why, quoteMsgsId, gid) {
    try { if (target) target.quoteWhy = why; } catch {  }
    try { layerTrace('quote', String(gid ?? ''), 'decide', { scope: 'group', short: 'why=' + why + ' q=' + (quoteMsgsId ? 'yes' : 'none') }); } catch {  }
    try { traceInbound({ ev: 'quote', scope: 'group', gid, why }); } catch {  }
}

const LEAD_NAME_RE = /^([^\\s@，。,.!?！？、：:；;「」『』（）()【】\\[\\]]{1,20})(?=[\\s，。,.!?！？、：:；;]|$)/;
function leadBareName(text) {
    const s = String(text ?? '');
    const m = LEAD_NAME_RE.exec(s);
    if (!m) return null;
    return { name: m[1], rest: s.slice(m[0].length).replace(/^[ \\t]+/, '') };
}

function applyQuoteDecisionToSend(payload) {
    const t = payload && payload.target;
    if (!t || t.scope !== 'group' || !t.msgId) return;
    const plan = QUOTE_PLANS.get(String(t.targetId ?? ''));
    if (!plan || plan.decided) return;
    if (Date.now() - Number(plan.t || 0) > QUOTE_PLAN_TTL) return;   
    const content = String(payload.markdown?.content ?? payload.content ?? '');
    if (!content.trim()) return;
    let forcedQuoteId = null;
    let forcedWhy = null;
    try {
        const field = (payload.markdown && typeof payload.markdown.content === 'string') ? 'markdown'
            : (typeof payload.content === 'string' ? 'content' : null);
        if (field) {
            const body = String(payload[field]);
            const lead = (body && body[0] !== '@') ? leadBareName(body) : null;
            const id = lead ? lookupNameId(lead.name) : null;
            if (id) {
                const sender = String(plan.trigger?.senderId ?? '').toUpperCase();
                if (sender && sender === String(id).toUpperCase()) {
                    payload[field] = (field === 'markdown'
                        ? '<qqbot-at-user id="' + id + '" /> '
                        : '') + lead.rest;
                    forcedQuoteId = String(plan.trigger?.msgId ?? '') || null;
                    forcedWhy = 'named';
                } else {
                    payload[field] = lead.rest;
                }
            }
        }
    } catch {  }
    let atInjected = false;
    try {
        const fieldNow = (payload.markdown && typeof payload.markdown.content === 'string') ? 'markdown'
            : (typeof payload.content === 'string' ? 'content' : null);
        const alreadyAt = fieldNow ? /<qqbot-at-user[\s>]/.test(String(payload[fieldNow])) : false;
        const wantAt = String(process.env.QQBOT_AT_INJECT ?? '1').trim() !== '0'
            && fieldNow === 'markdown'          
            && !alreadyAt && !forcedQuoteId;
        const sid = String(plan.trigger?.senderId ?? '').toUpperCase();
        if (wantAt && sid && isQuestionLike(plan.trigger?.text)) {
            payload[fieldNow] = '<qqbot-at-user id="' + sid + '" /> ' + String(payload[fieldNow] || '');
            atInjected = true;
        }
    } catch {  }
    plan.decided = true;
    const rt = plan.target || null;
    if (rt && rt.noQuote === true) {
        delete payload.messageReference;
        noteQuoteWhy(rt, 'none', null, t.targetId);
        return;
    }
    let d;
    try { d = chooseQuoteTarget({ replyText: String(payload.markdown?.content ?? payload.content ?? content), trigger: plan.trigger, recent: plan.recent }); }
    catch { d = { quoteMsgId: null, mentionName: null, why: 'none' }; }
    let useId = null;
    const wantId = forcedQuoteId || d.quoteMsgId;
    if (wantId) {
        try {
            const cached = getCachedReplyIds('group', String(t.targetId ?? ''));
            useId = cached.some((c) => c && c.kind === 'msg' && c.id === wantId) ? wantId : null;
        }
        catch { useId = null; }
    }
    if (useId) {
        payload.messageReference = { message_id: useId };
        if (rt) rt.quoteMsgId = useId;
    }
    else {
        delete payload.messageReference;
        if (rt) rt.quoteMsgId = null;
    }
    noteQuoteWhy(rt, useId ? (forcedWhy || d.why) : 'none', useId, t.targetId);
}

function isQuestionLike(text) {
    const s = String(text ?? '').trim();
    if (!s) return false;
    if (/[?？]/.test(s)) return true;
    return /(什么|怎么|为什么|为啥|哪[个条里张把]|几点|多久|多少|是不是|能不能|会不会|有没有|吗$|呢$)/.test(s);
}

function installQuoteHook(bot) {
    if (!bot || (typeof bot.send !== 'function' && typeof bot.sendMarkdown !== 'function')) return;
    if (bot.__qqbotQuoteHooked || QUOTE_HOOKED.has(bot)) return;
    const orig = bot.send;
    const origMd = bot.sendMarkdown;
    try {
        if (typeof orig === 'function') {
            bot.send = function (payload, ...rest) {
                try { applyQuoteDecisionToSend(payload); } catch {  }
                return orig.call(this, payload, ...rest);
            };
        }
        if (typeof origMd === 'function' && typeof orig === 'function') {
            bot.sendMarkdown = function (target, content, opts) {
                const payload = {
                    target: { scope: target?.scope, targetId: target?.targetId, msgId: target?.msgId },
                    msgType: 2,                       
                    markdown: { content },
                    ...(opts?.keyboard ? { keyboard: opts.keyboard } : {}),
                };
                try { applyQuoteDecisionToSend(payload); } catch {  }
                const changed = payload.markdown?.content !== content;
                if (payload.messageReference || changed) {
                    return orig.call(this, payload);
                }
                return origMd.call(this, target, content, opts);
            };
        }
    }
    catch { return; }   
    QUOTE_HOOKED.add(bot);
    try { Object.defineProperty(bot, '__qqbotQuoteHooked', { value: true, enumerable: false, configurable: true }); } catch {  }
}

async function processInbound(ctx, manager, config, logger, mergedText = null, inputs = undefined) {
    const baseMsg = ctx.message;
    const records = managerRecordPort(manager);
    let msg = prepareInboundContent({ baseMsg, mergedText, logger, captureForwardForensics, forwardDigest, forwardNestedOnly, clipSafe });
    const mwState = ctx.state;
    const bot = wrapBot(ctx.bot, logger);
    const scope = msg.kind === 'group' ? 'group' : 'c2c';
    const peerId = scope === 'group' ? (msg.groupOpenid ?? msg.senderId) : msg.senderId;
    traceInbound({
        ev: 'turn', scope, gid: peerId, who: msg.senderId,
        m: mwState?.mention?.wasMentioned === true || msg.rawEventType === 'GROUP_AT_MESSAGE_CREATE',
        n: String(msg.content ?? '').length,
    });
    try { publishGroupScope(scope === 'group' ? String(peerId) : ''); } catch {  }
    logger.info(`[scope] group=${scope === 'group' ? peerId : '(c2c)'} cross=0（档案可跨群·记录不跨）`);
    let imageGuardTurn = false;
    const replyTarget = {
        scope,
        targetId: peerId,
        msgId: msg.messageId,
    };
    prepareQuotePlan({ scope, peerId, msg, replyTarget, bot, noteQuoteRecent, quoteRecentOf, QUOTE_PLANS, installQuoteHook });
    if (await runFishRecall({ scope, bot, peerId, msg, logger, maybeNoteRecall, maybeFishRecall, stageMark, traceInbound })) return;
    const __body = buildInboundBody({ msg, mwState, scope, peerId, logger, assembleAgentBody, stageNote, traceInbound });
    if (__body.empty) return;
    let agentBody = __body.agentBody;
    agentBody = applyC2cIdentity({ agentBody, scope, senderId: msg.senderId, masterOpenid, ownerCardLine, profileLine });
    logger.info(`Processing: scope=${scope} peerId=${peerId} body="${agentBody.slice(0, 200)}"`);
    const __guard = evaluateContentGuard({ content: String(msg.content ?? ''), scope, peerId, who: msg.senderId, logger, traceInbound, guardKind });
    if (__guard.action === 'stop') return;
    const wasMentioned = resolveMention({ mwState, msg, agentBody, scope, peerId, logger }).wasMentioned;
    let __gateIsOwner = false;
    try { __gateIsOwner = String(msg.senderId ?? '') === String(masterOpenid() ?? ''); } catch { __gateIsOwner = false; }
    try {
        const __adm = handleConflictAdminCommand({ text: String(msg.content ?? ''), senderId: msg.senderId, peerId, isOwner: __gateIsOwner, mentioned: wasMentioned, scope });
        if (__adm && __adm.handled) {
            logger.info(`[conflict] admin command action=${__adm.action ?? '?'} ok=${__adm.ok === true}`);
            try { await sendResolvedMarkdown(bot, replyTarget, String(__adm.reply ?? ''), { notice: true }); } catch {  }
            traceInbound({ ev: 'drop', scope, gid: peerId, who: msg.senderId, why: 'conflict-admin' });
            return;
        }
    } catch {  }
    let __conflictSeen = { hit: false };
    if (scope === 'group') {
        try {
            __conflictSeen = observeConflictMessage({ peerId, senderId: msg.senderId, text: String(msg.content ?? ''), wasMentioned, isOwner: __gateIsOwner });
        } catch { __conflictSeen = { hit: false }; }
    }

    try {
        if (decideQuoteNoQuote({ wasMentioned, scope, content: String(msg.content ?? '') })) replyTarget.noQuote = true;
    } catch {  }
    const __imgSig = classifyImageSignals({ agentBody, attachments: msg.attachments, content: String(msg.content ?? ''), wasMentioned, extractImageSources, isImageAttachment, asksAboutImage });
    const imageSources = __imgSig.imageSources;
    const hasImage = __imgSig.hasImage;
    const askedImage = __imgSig.askedImage;
    if (scope === 'group' && imageSources.length) {
        try {
            const noted = noteRecentImage({ peerId, senderId: msg.senderId, text: agentBody, logger });
            traceInbound({ ev: 'imgring', gid: peerId, who: msg.senderId, n: imageSources.length, why: noted ? imageSources[0].kind : 'note-failed' });
        } catch {  }
    }
    if (scope === 'group' && !wasMentioned && !String(msg.content ?? '').trim().startsWith('/')) {
        await stageMark('silentCapture', () => maybeSilentCapture({ msg, scope, peerId, logger, why: 'non-mention' }), { peer: String(peerId).slice(-8) });
    }
    await captureRawForensics({ msg, scope, peerId });
    let attendanceRecorded = false;
    let imgGroupTrusted = false;
    if (scope === 'group') {
        const __ig = evaluateGroupImageGuard({
            msg, scope, peerId, wasMentioned, hasImage, askedImage, agentBody, records, logger,
            deps: { inConversationWindow, imgConvMinutes, featureValue, shouldSuppressImageTurn, recordAttendance, noteImageMention, traceInbound, stageNote },
        });
        agentBody = __ig.agentBody;
        attendanceRecorded = __ig.attendanceRecorded;
        imgGroupTrusted = __ig.imgGroupTrusted;
        if (__ig.stop) return;
        imageGuardTurn = __ig.imageGuardTurn;
    }
    recordTurnAttendance({ msg, scope, peerId, attendanceRecorded, deps: { stageNote, recordAttendance, traceInbound } });
    if (scope === 'group') {
        await __welcomeService.maybeWelcomeNewcomer(bot, replyTarget, msg, logger);
    }
    {
        const __cmd = await directCommands.dispatch({ msg, scope, peerId, bot, replyTarget, manager, config, logger, env: process.env });
        if (__cmd.handled) return;
    }
    noteProfileRefresh({ scope, logger, deps: { noteGroupMessageForRefresh } });
    {
        const __gates = await evaluateEntryGates({
            msg, scope, peerId, wasMentioned, logger,
            recentVolume, shouldSilence, shouldReplyGroup, markTrigger, layerTrace, loadSpeakGate, appendFileSync,
        });
        if (__gates.action === 'stop') return;
    }
    try { await waitForProactiveLease(scope, String(peerId ?? '')); } catch {  }
    const __open = await openTurnSession({ scope, peerId, msg, replyTarget, records, bot, logger, deps: { traceInbound, stageMark, classifySessionError, sendResolvedMarkdown, sessionFailureReply } });
    if (__open.stop) return;
    const record = __open.record;
    recordTurnStart(groupKeyOf(msg), record);
    if (scope === 'group' && wasMentioned) { try { noteMentionAt(record, Date.now()); } catch {  } }
    if (imageGuardTurn) {
        try {
            const __sidForGuard = sessionIdentityOf(record).sessionId;
            armImageGuard(__sidForGuard, 'group-image non-mention (free-debug)');
            logger.warn(`[img-guard] armed outbound suppress session=${__sidForGuard}`);
        } catch {  }
    }
    try {
        rememberWfSender(agentOf(record), msg.senderId);
    } catch {  }
    const __thinkAt = Date.now();
    const thinkTier = classifyThinkTier(msg.content);
    const __think = noteThinkStart(record, { at: __thinkAt, floorMs: THINK_FLOORS[thinkTier] });
    try {
        noteThinkFloor(__think.sessionId, __think.thinkStartedAt, __think.thinkFloorMs);
    } catch {  }
    logger.info(`[think] tier=${thinkTier} floor=${__think.thinkFloorMs}ms`);
    const { profile, peerNote, promiseNote } = __profileContext.collect({ msg, peerId, logger });
    try {
        noteHumanText(record, {
            text: clipTextSafe(String(msg.content ?? ''), 120).text,
            senderId: String(msg.senderId ?? ''),
            senderName: String(msg.senderName ?? ''),
        });
    } catch {  }
    const __mood = await collectMood({
        msg, scope, peerId, wasMentioned, replyTarget, logger,
        conflictSeen: __conflictSeen,
        deps: {
            masterOpenid, insultFallbackGate, bindLlm: () => { bindLlm(hostServiceOf(manager, 'llm')); }, classifyInsult,
            updateMood, bumpAnger, stateLine, selfAffectLine, LINES, personaHint, jokeHint, desireHint, crossGroupBrief, echoHint, pendingQuestionHint, layerTrace,
            noteSemanticConflict,
        },
    });
    let mood = __mood.mood;
    const isOwner = __mood.isOwner;
    const scopeRule = scope === 'group'
        ? '〔作用域〕只答本群；档案·记录不跨群。\n'
        : '';
    const substanceRule = scope === 'group'
        ? '〔接话〕接不接、接什么，由你读**这段上下文**判断：能加东西（数据/出处/判断/纠正/下一步）就说，只是复述或起哄就别说；[[SKIP]] 是合法选择，不必为了有反应而开口。\n'
        : '';
    const __fetched = await collectInboundContext({
        msg, scope, peerId, wasMentioned, agentBody, record, isOwner, imageGuardTurn, imgGroupTrusted, hasImage, askedImage,
        scopeRule, substanceRule,
        ctx: hostServicesOf(manager),
        logger,
        deps: {
            prefsLine, wantsDirectives, directivesLine, homeBrief, sessionIdentityOf, lastSayOf, topicHint, clockLine, routeHint, appendFileSync, logger, layerTrace,
            joinHint, lexiconHint, loadGengwiki: () => import('./gengwiki-hint.js'), memLine, autoRecallLine, homeGlanceLine, loadAutotool: () => import('./autotool-inject.js'),
            inlineImageBlocks, imagePersistenceAllowed, traceInbound, composeImageNote, noImageHint,
            termHintFor, styleExpLine, groupRuleLine, onceFor, groupProfileBlock, dutyHint, abstractHint, abstractLevel, abstractRule,
        },
    });
    const { prefs, rules, home, drift, today, route, join, lex, gengwiki, mem, autoRecall, homeGlance, autotool, imageBlocks, imageNote, termHint, styleExp, groupRule, groupProfile, absHint, absRule } = __fetched;
    const bodyText = await __bodyEmitter.emit({
        parts: { home, rules, profile, prefs, mood, today, groupRule, scopeRule, substanceRule, absRule, gengwiki, mem, autoRecall, homeGlance, groupProfile, autotool, peerNote, promiseNote, styleExp, drift, join, lex, absHint, termHint, route, imageNote },
        agentBody, msg, scope, peerId, logger,
    });
    try {
        noteInjectedText(scope, peerId, bodyText, Date.now());
    } catch {  }
    try { await manager?.ensureDeliverable?.(record); } catch (err) { logger.warn(`ensureDeliverable failed: ${err instanceof Error ? err.message : String(err)}`); }
    await deliverToAgent({
        record, config, inputs, scope, peerId, msg, imageBlocks, bodyText, logger,
        deps: { createUserMessage, traceInbound, stageMark, stageNote, markGroupHistoryConsumed, markGroupReplied, noteDirectReply, recentVolume },
    });
}
export async function handleInbound(ctx, manager, config, logger, inputs) {
    const msg = ctx.message;
    const scope = msg.kind === 'group' ? 'group' : 'c2c';
    try {
        const __leasePeer = scope === 'group' ? String(msg.groupOpenid ?? msg.senderId ?? '') : String(msg.senderId ?? '');
        noteHumanInboundAt(scope, __leasePeer, Date.now());
        await waitForProactiveLease(scope, __leasePeer);
    } catch {  }
    const text = String(msg.content ?? '').trim();
    const mentioned = ctx.state?.mention?.wasMentioned === true || msg.rawEventType === 'GROUP_AT_MESSAGE_CREATE';
    const isCommand = /^\/\S/.test(text);
    const hasAttach = Array.isArray(msg.attachments) && msg.attachments.length > 0;
    const visualOnly = classifyVisualOnly({ text, attachments: msg.attachments }).only;
    const bypass = scope !== 'group' || !(DEBOUNCE_MS > 0) || mentioned || isCommand || (hasAttach && !visualOnly);
    const gid = groupKeyOf(msg);
    try { markStaleIfUnsent(gid, logger); } catch {  }
    traceInbound({
        ev: 'in', scope, gid: msg.groupOpenid ?? msg.senderId, who: msg.senderId,
        m: mentioned, n: text.length,
    });
    const key = `${msg.groupOpenid ?? msg.senderId}|${msg.senderId}`;
    if (bypass) {
        let turnCtx = ctx;
        let turnMergedText = null;
        if (!isCommand && typeof __burstDebouncer.take === 'function') {
            try {
                const prev = __burstDebouncer.take(key);
                const prevTexts = Array.isArray(prev?.texts) ? prev.texts.filter((t) => typeof t === 'string' && t.length > 0) : [];
                const prevAtts = Array.isArray(prev?.ctx?.message?.attachments) ? prev.ctx.message.attachments : [];
                if (prev && (prevTexts.length > 0 || prevAtts.length > 0)) {
                    const curAtts = Array.isArray(msg.attachments) ? msg.attachments : [];
                    const mergedAtts = [...prevAtts, ...curAtts];
                    let absorbedMsg = msg;
                    if (mergedAtts.length > 0) absorbedMsg = { ...msg, attachments: mergedAtts };
                    let absorbedState = ctx?.state;
                    const prevState = prev.ctx?.state;
                    if (prevState && typeof prevState === 'object' && ctx?.state && typeof ctx.state === 'object') {
                        absorbedState = { ...ctx.state };
                        for (const field of ['downloadedFiles', 'processedAttachments']) {
                            const a = Array.isArray(prevState[field]) ? prevState[field] : [];
                            const b = Array.isArray(ctx.state[field]) ? ctx.state[field] : [];
                            if (a.length || b.length) absorbedState[field] = [...a, ...b];
                        }
                    }
                    const curRaw = String(msg.content ?? '').trim();
                    if (prevTexts.length > 0) {
                        turnMergedText = [...prevTexts, curRaw].filter((s) => s && s.length > 0).join('\n');
                        if (!turnMergedText) turnMergedText = null;
                    }
                    turnCtx = { ...ctx, message: absorbedMsg, state: absorbedState };
                    try {
                        traceInbound({ ev: 'absorb', scope, gid: msg.groupOpenid ?? msg.senderId, who: msg.senderId, m: mentioned, n: String(turnMergedText ?? curRaw).length, burst: prevTexts.length, why: `atts=${prevAtts.length}` });
                    } catch {  }
                }
            } catch {  }
        }
        await enqueueGroupTurn(gid, () => stageMark('turnBody', () => runHumanInboundTurn(turnCtx, manager, config, logger, turnMergedText, inputs), { peer: String(gid).slice(-8) }), logger);
        return;
    }
    let holdCtx = ctx;
    let holdMsg = msg;
    try {
        const prev = typeof __burstDebouncer.peek === 'function' ? __burstDebouncer.peek(key) : null;
        const prevAtts = Array.isArray(prev?.ctx?.message?.attachments) ? prev.ctx.message.attachments : [];
        if (prev && prevAtts.length > 0) {
            if (!hasAttach) {
                holdCtx = prev.ctx;
                holdMsg = prev.meta?.msg ?? prev.ctx.message;
            } else {
                const curAtts = Array.isArray(msg.attachments) ? msg.attachments : [];
                const mergedAtts = [...prevAtts, ...curAtts];
                const mergedMsg = { ...msg, attachments: mergedAtts };
                const prevState = prev.ctx?.state;
                const curState = ctx?.state;
                let mergedState = curState;
                if (prevState && typeof prevState === 'object' && curState && typeof curState === 'object') {
                    mergedState = { ...curState };
                    for (const field of ['downloadedFiles', 'processedAttachments']) {
                        const a = Array.isArray(prevState[field]) ? prevState[field] : [];
                        const b = Array.isArray(curState[field]) ? curState[field] : [];
                        if (a.length || b.length) mergedState[field] = [...a, ...b];
                    }
                }
                holdCtx = { ...ctx, message: mergedMsg, state: mergedState };
                holdMsg = mergedMsg;
            }
        }
    } catch {  }
    const entry = __burstDebouncer.hold(key, { text, ctx: holdCtx, meta: { manager, config, logger, inputs, msg: holdMsg } });
    try { traceInbound({ ev: 'hold', scope: 'group', gid: msg.groupOpenid ?? msg.senderId, who: msg.senderId, n: text.length, burst: entry.texts.length }); } catch {  }
    logger.info(`[debounce] wait ${DEBOUNCE_MS}ms burst=${entry.texts.length} sender=${String(msg.senderId ?? '').slice(-8)}`);
}
async function runHumanInboundTurn(ctx, manager, config, logger, mergedText = null, inputs = undefined) {
    const msg = ctx?.message;
    const scope = msg?.kind === 'group' ? 'group' : 'c2c';
    const peer = scope === 'group' ? String(msg?.groupOpenid ?? msg?.senderId ?? '') : String(msg?.senderId ?? '');
    const ticket = beginHumanTurn(scope, peer);
    try {
        return await processInbound(ctx, manager, config, logger, mergedText, inputs);
    } finally {
        endHumanTurn(ticket);
    }
}

let wsMod = null;
let wsLoadTried = false;
async function loadWorkspace() {
    if (wsLoadTried) return wsMod;
    wsLoadTried = true;
    try { wsMod = await import('./workspace.mjs'); } catch { wsMod = null; }
    return wsMod;
}
let speakGateMod = null;
let speakGateLoadTried = false;
async function loadSpeakGate() {
    if (speakGateLoadTried) return speakGateMod;
    speakGateLoadTried = true;
    try { speakGateMod = await import('./speak-gate.js'); } catch { speakGateMod = null; }
    return speakGateMod;
}

function assembleAgentBody(msg, state, scope, logger) {
    const isGroup = scope === 'group';
    const wasMentioned = state.mention?.wasMentioned ?? false;
    const userContent = buildUserContent(msg, state, logger);
    if (isEmptyMessage(userContent, msg.attachments, isGroup, wasMentioned))
        return null;
    const quotePart = buildQuotePart(state.quote);
    let isOwnerNow = false;
    try { isOwnerNow = String(msg.senderId ?? '') === String(masterOpenid() ?? ''); } catch { isOwnerNow = false; }
    const userMessage = buildUserMessage(userContent, quotePart, msg.senderId, msg.senderName, isGroup, wasMentioned, isOwnerNow);
    const dynamicCtx = buildDynamicCtx(msg, state);
    const base = dynamicCtx ? `${dynamicCtx}${userMessage}` : userMessage;
    let volume = 0;
    try { volume = isGroup ? recentVolume(msg.groupOpenid ?? msg.senderId) : 0; } catch { volume = 0; }
    let rawLines = null;
    const turnHead = mixedHeadline(state?.merged);
    if (isGroup) {
        try {
            const full = fullHistory(msg.groupOpenid ?? msg.senderId ?? '', { now: Date.now() });
            if (full.length) rawLines = full.flatMap((h) => attribLines(h));
        } catch { rawLines = null; }
    }
    const agentBody = buildAgentBody(base, state.history, isGroup, wasMentioned, logger, volume, rawLines);
    const withTurnHead = (body) => (turnHead ? `${turnHead}\n${body}` : body);
    const tier = adaptTier(volume);
    const ownLimit = tier ? tier.own : OWN_SAY_LIMIT;
    const own = isGroup ? recentOwnLines(msg.groupOpenid ?? '', ownLimit) : [];
    if (!own.length) return withTurnHead(agentBody);
    const GROUP_CLAIM = /(这个群|这群|本群|一半人|日常是|大多是|基本都是|都在聊|现场在聊|今天在聊)/;
    const safe = own.filter((r) => !GROUP_CLAIM.test(String(r.text ?? '')));
    if (!safe.length) return withTurnHead(agentBody);
    return withTurnHead(LINES.selfHistoryTitle + '\n'
        + safe.map((r) => LINES.selfHistoryLine(fmtOwnDay(r.t), r.text)).join('\n')
        + '\n\n' + agentBody);
}
const OWN_SAY_WINDOW_MS = (() => {
    const m = Number(process.env.QQBOT_OWN_SAY_WINDOW_MIN ?? 1440);
    if (!Number.isFinite(m) || m <= 0) return Number.POSITIVE_INFINITY;
    return m * 60 * 1000;
})();
const OWN_SAY_LIMIT = (() => {
    const n = Math.floor(Number(process.env.QQBOT_OWN_SAY_LIMIT ?? 10));
    if (!Number.isFinite(n) || n <= 0) return 10;
    return Math.min(20, n);
})();
function fmtOwnDay(t) {
    try {
        const d = new Date(Number(t) || 0);
        if (!Number.isFinite(d.getTime()) || d.getTime() <= 0) return '?';
        return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    } catch { return '?'; }
}
let ownSayCache = { key: '', rows: [] };
function ownSayPaths() {
    try {
        const dir = join(HOME, '自述');
        return readdirSync(dir)
            .filter((f) => /^我说过的话.*\.jsonl$/.test(f))
            .sort()
            .map((f) => join(dir, f));
    } catch { return []; }
}
function recentOwnLines(peerId, limit = OWN_SAY_LIMIT) {
    try {
        if (!peerId) return [];
        const paths = ownSayPaths();
        if (!paths.length) return [];
        const key = paths.map((p) => {
            try { const st = statSync(p); return `${p}|${st.mtimeMs}|${st.size}`; } catch { return p; }
        }).join(';');
        if (ownSayCache.key !== key) {
            const rows = [];
            for (const p of paths) {
                for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
                    if (!line.trim()) continue;
                    let r; try { r = JSON.parse(line); } catch { continue; }
                    if (!r?.peerId || !r?.text) continue;
                    rows.push({ peerId: String(r.peerId), t: Date.parse(String(r.t)) || 0, text: String(r.text).replace(/\s+/g, ' ').slice(0, 80) });
                }
            }
            rows.sort((a, b) => a.t - b.t);
            ownSayCache = { key, rows };
        }
        const now = Date.now();
        const floor = now - OWN_SAY_WINDOW_MS;
        return ownSayCache.rows
            .filter((r) => r.peerId === `group:${peerId}` && r.t >= floor && r.t <= now + 5000)
            .slice(-limit);
    } catch { return []; }
}
function buildUserContent(msg, state, logger) {
    const parts = [];
    const text = (msg.content ?? '').trim();
    if (text) {
        parts.push(text);
    }
    const voiceTexts = extractVoiceTexts(msg.attachments, state.processedAttachments, logger);
    if (voiceTexts.length > 0) {
        for (const vt of voiceTexts) {
            const durationTag = vt.duration ? ` (${vt.duration}s)` : '';
            parts.push(`[Voice message${durationTag}] ${vt.text}`);
        }
    }
    const attachmentTags = buildAttachmentTags(msg.attachments);
    if (attachmentTags) {
        parts.push(attachmentTags);
    }
    return parts.join('\n');
}
function buildDynamicCtx(msg, state) {
    const lines = [];
    if (msg.attachments && msg.attachments.length > 0) {
        const downloadedByFilename = new Map((state.downloadedFiles ?? []).map(d => [d.filename, d]));
        const voices = [];
        for (const att of msg.attachments) {
            const kind = classifyContentType(att.content_type);
            if (kind === 'voice') {
                voices.push(att);
                continue;
            }
            const d = downloadedByFilename.get(att.filename);
            lines.push(`- ${renderMediaLine(kind, att.filename, d?.localPath, att.url, att.size)}`);
        }
        if (voices.length > 0) {
            const asrTexts = voices.map(a => a.asr_refer_text).filter(Boolean);
            if (asrTexts.length > 0) {
                lines.push(`- ASR: ${asrTexts.join(' | ')}`);
            }
            else {
                const urls = voices.map(a => a.url).filter(Boolean);
                if (urls.length > 0)
                    lines.push(`- Voice: ${urls.join(', ')}`);
            }
        }
    }
    const quoteAttachments = state.quote?.attachments;
    if (quoteAttachments && quoteAttachments.length > 0) {
        const downloadedQuote = new Map((state.downloadedQuoteFiles ?? []).map(d => [d.filename, d]));
        lines.push('[Reference attachments]');
        for (const qa of quoteAttachments) {
            const kind = classifyContentType(qa.contentType);
            const d = downloadedQuote.get(qa.filename ?? '');
            if (kind === 'voice') {
                if (qa.asrText)
                    lines.push(`  - Voice: ${qa.asrText}`);
                continue;
            }
            lines.push(`  - ${renderMediaLine(kind, qa.filename, d?.localPath, qa.url, undefined)}`);
        }
    }
    return lines.length > 0 ? lines.join('\n') + '\n\n' : '';
}
function buildAgentBody(base, history, isGroup, wasMentioned, logger, volume = 0, rawLines = null) {
    if (!isGroup || ((!history || history.length === 0) && (!rawLines || rawLines.length === 0))) {
        return base;
    }
    const tier = adaptTier(volume);
    let historyLines;
    let tag;
    if (rawLines && rawLines.length) {
        historyLines = rawLines;
        const chars = rawLines.reduce((n, l) => n + l.length, 0);
        tag = `全量 ${rawLines.length} 行 / ${chars} 字（出勤流水 10 分钟窗 · 未压缩）`;
    } else if (tier) {
        const r = adaptiveHistoryLines(history, tier);
        historyLines = r.lines;
        tag = `活跃 ${volume} 条/窗口 ⇒ ${tier.name} 档：${historyLines.length} 行 / ${r.chars} 字`
            + `（预算 ${tier.budget} · 组 ${r.groups} 合并 ${r.merged}）`;
    } else {
        historyLines = history.slice(-HISTORY_INJECT_LIMIT).flatMap((h) => attribLines({
            t: h?.t ?? h?.timestamp, senderId: h?.senderId, senderName: h?.senderName, content: h?.content, mixed: h?.mixed,
        }));
        tag = `注入 ${historyLines.length}/${history.length} 条（上限 ${HISTORY_INJECT_LIMIT}${ADAPT_ON ? ' · 冷清走原路径' : ' · 自适应已关'}）`;
    }
    try { logger?.info?.(`[history] ${tag}`); } catch {  }
    try {
        appendFileSync(process.env.QQBOT_INJECTION_LOG || 'D:/qqbot-data/QQ群数据/injection-log.jsonl', JSON.stringify({
            t: new Date().toISOString(),
            type: 'history',
            mode: rawLines && rawLines.length ? 'full' : (tier ? 'adapt-' + tier.name : 'pool'),
            lines: historyLines.length,
            chars: historyLines.reduce((n, l) => n + String(l).length, 0),
            volume,
        }) + '\n');
    } catch {  }
    return [
        '[Chat history begins]',
        ...historyLines,
        '',
        '[Chat history ends]',
        '[Current message]',
        base,
    ].join('\n');
}
function extractVoiceTexts(attachments, processed, _logger) {
    const results = [];
    if (processed) {
        for (const pa of processed) {
            if (pa.type === 'voice' && pa.voiceText) {
                results.push({
                    text: pa.voiceText,
                    duration: pa.duration,
                    source: pa.voiceSource ?? 'stt',
                });
            }
        }
    }
    if (results.length === 0 && attachments) {
        for (const att of attachments) {
            if (isVoiceContentType(att.content_type) && att.asr_refer_text) {
                results.push({
                    text: att.asr_refer_text.trim(),
                    source: 'asr',
                });
            }
        }
    }
    return results;
}
function buildAttachmentTags(attachments) {
    if (!attachments || attachments.length === 0)
        return '';
    const labels = {
        image: '[图片]',
        video: '[视频]',
        file: '[文件]',
    };
    const seen = new Set();
    const tags = [];
    for (const att of attachments) {
        const kind = classifyContentType(att.content_type);
        if (kind === 'voice' || seen.has(kind))
            continue;
        seen.add(kind);
        const label = labels[kind];
        if (label)
            tags.push(label);
    }
    return tags.join(' ');
}
//# sourceMappingURL=inbound.js.map
