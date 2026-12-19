import { installQQPrompt } from "../prompt/install.js";
import fs, { mkdirSync } from 'node:fs';
import path from 'node:path';
import { legacyDerivedSessionId, mintSessionId } from "./session-id.js";
import { SessionId } from '@deepseek-ai/dsh-session';
import { createHostAdapter } from "../host/adapter.js";
import { resolveAgentCwd } from "../shared/dirs.js";
import { ModelResolver } from "../model/model-resolver.js";
import { IdleEvictor } from "./idle-evictor.js";
import { SessionArchivedError, SessionBusyError, classifySessionError, isSessionOwnedError } from "./errors.js";
import { msgCountOf, setMsgCount, lastHumanTextOf, sessionIdOf, agentOf, sessionKeyOf, handleOf, scopeOf, peerIdOf, setForkedSession, isProactiveRecord, isProactiveLeaseActiveForSession } from "../transport/inbound-session-record.mjs";
const RESUME_OWNERSHIP_RETRY_DELAYS_MS = [100, 250, 500];
const DISPOSAL_WAIT_MAX_MS = 5_000;
const FAILURE_NOTICE_REPEAT_MS = 15_000;
import { clipTextSafe, handleEvicted, scrubTurnText, writeSessionDigest } from "../features/home-store.js";
import { resetPeer as resetInjectOnce } from "../transport/inject-once.js";
import { localDayKey, rotateDayState, lastActiveState, readTurnCounts, writeTurnCount } from './rotate-state-store.js';
import { SessionEpochs } from './session-epochs.js';
import { withModelOverrideRollback } from './model-override-tx.js';
export { localDayKey, rotateDayState, lastActiveState };
import { recentImageMemo } from "../transport/image-inline.mjs";
import { decideColdStartRotate } from './rotate-policy.js';

export function isProactiveSessionKey(key) {
    return String(key ?? '').endsWith('#proactive');
}
function isProactiveTurn(record, key) {
    return isProactiveSessionKey(key) || isProactiveSessionKey(sessionKeyOf(record)) || isProactiveSessionKey(peerIdOf(record)) || isProactiveRecord(record)
        || isProactiveLeaseActiveForSession(sessionIdOf(record));
}

let memoryMod = null;
let memoryLoadTried = false;
function memLog(o = {}) {
    try {
        const p = process.env.QQBOT_MEMORY_LOG || path.join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'memory-log.jsonl');
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.appendFileSync(p, JSON.stringify({ t: new Date().toISOString(), src: 'session-manager', ...o }) + '\n', 'utf8');
    } catch {  }
}
async function loadMemoryStore() {
    if (!memoryLoadTried) {
        memoryLoadTried = true;
        for (const spec of ['./memory-store.js', '../media/memory-store.js']) {
            try { memoryMod = await import(spec); break; } catch {  }
        }
    }
    return memoryMod;
}


function eventsOf(session) {
    if (!session) return [];
    const norm = (v) => (Array.isArray(v) ? v : (Array.isArray(v?.events) ? v.events : null));
    const direct = norm(session.events);
    if (direct) return direct;
    for (const fn of ['snapshotEvents', 'ownEvents']) {
        try {
            const v = typeof session[fn] === 'function' ? session[fn]() : null;
            const got = norm(v);
            if (got) return got;
        } catch {  }
    }
    return [];
}

function countTurns(session, { only = 'user' } = {}) {
    const events = eventsOf(session);
    if (!Array.isArray(events) || !events.length) return 0;
    let n = 0;
    for (const ev of events) {
        const t = ev?.type;
        if (t !== 'user/message' && t !== 'assistant/message') continue;
        if (only === 'user' && t !== 'user/message') continue;
        n += 1;
    }
    return n;
}
function messageOf(ev) {
    if (!ev || typeof ev !== 'object') return null;
    if (ev.message && typeof ev.message === 'object') return ev.message;   
    const d = ev.data;
    if (d && typeof d === 'object') {
        if (d.message && typeof d.message === 'object') return d.message;  
        if (Array.isArray(d.content)) return d;                            
    }
    return null;
}
function isSystemish(ev) {
    const k = ev?.data?.source?.kind;
    return typeof k === 'string' && k !== 'user' && k !== 'group' && k !== 'c2c';
}
function turnsOf(record) {
    const events = eventsOf(agentOf(record)?.session);
    if (!Array.isArray(events))
        return [];
    const out = [];
    for (const ev of events) {
        if (ev?.type !== 'user/message' && ev?.type !== 'assistant/message')
            continue;
        if (isSystemish(ev))
            continue;
        const text = extractMessageText(messageOf(ev));
        if (!text)
            continue;
        out.push({ role: ev.type === 'user/message' ? 'user' : 'assistant', text });
    }
    return out.slice(-40);   
}
function buildRotateDigest(turns = []) {
    const list = Array.isArray(turns) ? turns : [];
    const users = list.filter((t) => t?.role === 'user')
        .map((t) => scrubTurnText(t.text, 50)).filter(Boolean);
    const bots = list.filter((t) => t?.role === 'assistant')
        .map((t) => scrubTurnText(t.text, 40)).filter(Boolean);
    const bits = [];
    if (users.length) bits.push(`别人最后说「${users[users.length - 1]}」`);
    if (users.length > 1) bits.push(`之前「${users[Math.max(0, users.length - 3)]}」`);
    if (bots.length) bits.push(`你回过「${bots[bots.length - 1]}」`);
    const text = bits.join('；');
    return clipTextSafe(text, 239, '…').text;
}

function imageMemoLine(peerId) {
    try {
        const rows = recentImageMemo(peerId);
        if (!rows.length) return '';
        const vals = rows.map((r) => r.value).join('｜');
        return `上一段有图${rows.length}张（约${rows[0].ageMin}分钟前的，图源：${vals}；`
            + '要看就 qqbot_describe_image 传这条路径/URL，别猜图里有什么；URL 过期就请对方重发）';
    } catch { return ''; }
}
async function consolidateSession(record, turns) {
    const mod = await loadMemoryStore();
    if (typeof mod?.consolidate !== 'function')
        return { added: 0, kinds: [] };
    return mod.consolidate({
        sessionId: sessionIdOf(record),
        scope: scopeOf(record),
        peerId: peerIdOf(record),
        who: record?.senderId,
        turns,
    });
}
const COMPACTION_ERROR_HINTS = {
    busy: '压缩服务忙，请稍后重试',
    cancelled: '压缩已取消',
    changed: '历史在压缩过程中发生变化，请重试',
    commit: '压缩提交失败',
    persistence: '压缩完成但保存失败',
};
export function latestCompletedPrefixBoundary(events) {
    const list = events;
    let lastTurnEndSeq;
    for (let i = list.length - 1; i >= 0; i -= 1) {
        const candidate = list[i];
        if (candidate?.type === 'turn/end') {
            lastTurnEndSeq = candidate.seq;
            break;
        }
    }
    if (lastTurnEndSeq === undefined)
        return undefined;
    let boundary = lastTurnEndSeq;
    for (const next of list.slice(boundary + 1)) {
        if (next.type === 'turn/start'
            || (next.type === 'user/message' && next.surfaceOp === 'append')
            || next.type === 'agent/inbox/spliced')
            break;
        if (next.seq !== undefined)
            boundary = next.seq;
    }
    return boundary;
}
export class SessionManager {
    accountAccess;
    sessions = new Map();
    inflight = new Map();
    existingLocks = new Map();
    reopening = new Map();
    disposed = false;
    epochs = new SessionEpochs();
    disposing = new Map();
    failureNoticeAt = new Map();
    evictor;
    modelResolver;
    ctx;
    host;
    agents;
    config;
    logger;
    questionChannel;
    approvalChannel;
    constructor(ctx, agents, config, logger) {
        this.ctx = ctx;
        this.agents = agents;
        this.config = config;
        this.logger = logger;
        this.host = createHostAdapter(ctx, logger);
        this.logger.info(`host adapter capabilities: ${this.host.capabilities.join(', ')}`);
        this.modelResolver = new ModelResolver(ctx, config, logger, this.host);
        this.evictor = new IdleEvictor(this.sessions, config.sessionIdleTimeout, (key, record) => {
            this.logger.info(`evicting idle session: key=${key}`);
            this.sessions.delete(key);
            this.releasePrompt(agentOf(record));
            try {
                const snap = turnsOf(record).slice(-3);
                const last = String(lastHumanTextOf(record) ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
                if (last) handleEvicted({ key, sessionId: sessionIdOf(record), last, recent: snap });
            } catch {  }
            try {
                const turns = turnsOf(record);
                void consolidateSession(record, turns)
                    .then((r) => {
                        const n = Number(r?.added ?? 0);
                        if (n > 0) this.logger.info(`[memory] 会话巩固 +${n} 行（${(r.kinds ?? []).join('/') || '—'}）key=${key}`);
                    })
                    .catch((e) => this.logger.warn(`[memory] 巩固失败（已忽略）: ` + (e instanceof Error ? e.message : String(e))));
            } catch (e) {
                this.logger.warn(`[memory] 巩固失败（已忽略）: ` + (e instanceof Error ? e.message : String(e)));
            }
            agentOf(record).cancel({ kind: 'user' });
            void this.releaseHandle(key, handleOf(record));
            this.questionChannel?.cancelPending(key);
            this.approvalChannel?.cancelPending(key);
        });
    }
    releaseHandle(key, handle) {
        const tracked = handle.dispose().catch(() => { }).finally(() => {
            if (this.disposing.get(key) === tracked)
                this.disposing.delete(key);
        });
        this.disposing.set(key, tracked);
        return tracked;
    }
    async waitAtMost(work, ms, label) {
        let timer;
        const deadline = new Promise((resolve) => {
            timer = setTimeout(() => {
                this.logger.warn(`${label} still running after ${ms}ms, proceeding`);
                resolve();
            }, ms);
            timer.unref?.();
        });
        try {
            await Promise.race([work, deadline]);
        }
        finally {
            if (timer !== undefined)
                clearTimeout(timer);
        }
    }
    disposedError() {
        const err = new Error('im-qqbot: session manager disposed (plugin reload/teardown)');
        err.code = 'session-manager-disposed';
        return err;
    }
    async runKeyExclusive(key, work) {
        const prev = this.existingLocks.get(key) ?? Promise.resolve();
        const run = prev.then(() => work());
        const tail = run.then(() => { }, () => { });
        this.existingLocks.set(key, tail);
        try {
            return await run;
        }
        finally {
            if (this.existingLocks.get(key) === tail)
                this.existingLocks.delete(key);
        }
    }
    promptHandles = new WeakMap();
    attachPrompt(agent, scope) {
        if (this.promptHandles.has(agent))
            return;
        if (!agent.ctx.get?.('systemPrompt'))
            return;
        try {
            this.promptHandles.set(agent, installQQPrompt(agent.ctx, {
                scope,
                personaCard: () => '',
                extraPrompts: () => ({ group: this.config.groupPrompt, direct: this.config.directPrompt }),
            }));
        }
        catch (err) {
            this.logger.warn(`qq prompt install failed (session keeps working without it): ${errorText(err)}`);
        }
    }
    releasePrompt(agent) {
        const handle = this.promptHandles.get(agent);
        if (!handle)
            return;
        this.promptHandles.delete(agent);
        try {
            handle.dispose();
        }
        catch (err) {
            this.logger.warn(`qq prompt dispose failed: ${errorText(err)}`);
        }
    }
    getPresetsService() {
        try {
            return this.host.agentPresets();
        }
        catch {
            return undefined;
        }
    }
    async resolvePersistedPreset(sessionId) {
        return (await this.host.sessionHeader(sessionId))?.agentPreset;
    }
    getEffectiveModel(scope, peerId) {
        return this.modelResolver.getEffectiveRoute(this.sessionKey(scope, peerId));
    }
    getEffectivePreset(scope, peerId) {
        return this.getEffectivePresetByKey(this.sessionKey(scope, peerId));
    }
    getEffectivePresetByKey(key) {
        return this.modelResolver.getPreset(key) ?? this.config.preset;
    }
    async listPresets() {
        const presets = this.getPresetsService();
        if (!presets)
            return [];
        try {
            const list = await presets.list();
            return list.map((p) => ({ id: p.id, name: p.name, description: p.description }));
        }
        catch (err) {
            this.logger.warn(`list presets failed: ${err instanceof Error ? err.message : String(err)}`);
            return [];
        }
    }
    isModelSwitchBusy(record) {
        const status = agentOf(record)?.status;
        return typeof status === 'string' && status !== 'idle';
    }
    async setModelOverride(scope, peerId, route) {
        const key = this.sessionKey(scope, peerId);
        const busyNow = this.reopening.has(key) || this.inflight.has(key) || this.existingLocks.has(key);
        if (busyNow) {
            this.logger.info(`model switch refused (session opening/rotating/switching): key=${key}`);
            const err = new Error('当前会话正在打开、轮切或切换中，暂时不能切换模型，请稍后重试 /model');
            err.code = 'session-busy';
            throw err;
        }
        await this.runKeyExclusive(key, async () => {
            if (this.disposed)
                return;
            if (this.reopening.has(key) || this.inflight.has(key)) {
                this.logger.info(`model switch refused (session opening): key=${key}`);
                const err = new Error('当前会话正在打开或轮切中，暂时不能切换模型，请稍后重试 /model');
                err.code = 'session-busy';
                throw err;
            }
            const record = this.sessions.get(key);
            if (!record) {
                this.modelResolver.setOverride(key, route);
                this.logger.info(`model pref saved (no active session): key=${key} → ${route.provider}/${route.model}`);
                return;
            }
            if (this.isModelSwitchBusy(record)) {
                const status = String(agentOf(record)?.status ?? 'unknown');
                this.logger.info(`model switch refused (session busy): key=${key} status=${status}`);
                const err = new Error('当前会话正在生成中，暂时不能切换模型；等这一轮回复结束后再发 /model');
                err.code = 'session-busy';
                throw err;
            }
            let outcome;
            try {
                outcome = await withModelOverrideRollback({
                    modelResolver: this.modelResolver,
                    key,
                    route,
                    rebuild: () => this.rebuildSession(record, { route: this.modelResolver.withEffort(route) }),
                });
            }
            catch (err) {
                this.logger.warn(`model switch failed, pref rolled back: key=${key} err=${err instanceof Error ? err.message : String(err)}`);
                throw err;
            }
            if (outcome === 'fork') {
                this.logger.info(`model switched via fork: key=${key} → ${route.provider}/${route.model}`);
            } else {
                this.logger.info(`model switched via dispose fallback: key=${key} → ${route.provider}/${route.model}`);
            }
        });
    }
    async setPresetOverride(scope, peerId, presetId) {
        const key = this.sessionKey(scope, peerId);
        const presets = this.getPresetsService();
        if (!presets)
            return { ok: false, reason: 'unavailable' };
        let resolved;
        try {
            resolved = await presets.resolve(presetId);
        }
        catch (err) {
            return { ok: false, reason: 'unknown-preset', message: err instanceof Error ? err.message : String(err) };
        }
        if (resolved.broken !== undefined) {
            return { ok: false, reason: 'broken', message: resolved.broken };
        }
        this.modelResolver.setPreset(key, presetId);
        const hasActive = this.sessions.has(key);
        this.logger.info(`preset pref saved: key=${key} → ${presetId}${hasActive ? ' (active session locked, next session applies)' : ''}`);
        return { ok: true, presetId };
    }
    async clearPresetOverride(scope, peerId) {
        const key = this.sessionKey(scope, peerId);
        this.modelResolver.clearPreset(key);
        this.logger.info(`preset pref cleared: key=${key} (next session applies)`);
        return { ok: true };
    }
    async rebuildSession(record, options) {
        const key = sessionKeyOf(record);
        const events = this.host.sessionEvents(agentOf(record).session);
        const boundary = latestCompletedPrefixBoundary(events);
        if (boundary === undefined) {
            this.logger.warn(`fork unavailable (no completed turn), fallback to dispose: key=${key}`);
            this.sessions.delete(key);
            this.releasePrompt(agentOf(record));
            agentOf(record).cancel({ kind: 'user' });
            await this.releaseHandle(key, handleOf(record));
            return 'dispose';
        }
        const seed = await this.host.buildForkSeed(events, boundary);
        if (seed === undefined) {
            this.logger.warn(`fork seed unavailable (old host), fallback to dispose: key=${key}`);
            this.sessions.delete(key);
            this.releasePrompt(agentOf(record));
            agentOf(record).cancel({ kind: 'user' });
            await this.releaseHandle(key, handleOf(record));
            return 'dispose';
        }
        const childId = SessionId(mintSessionId());
        const effectiveRoute = this.modelResolver.withEffort(options.route ?? this.modelResolver.getEffectiveRoute(key));
        const composed = await this.composePreset(this.getEffectivePresetByKey(key));
        const created = await this.agents.create({
            sessionId: childId,
            seed,
            inheritedEventCount: boundary + 1,
            meta: {
                cwd: this.workspaceDir(),
                isSeeded: true,
                parentSession: sessionIdOf(record),
                ...(composed.agentPreset ? { agentPreset: composed.agentPreset } : {}),
            },
            ...(effectiveRoute ? { agentOptions: effectiveRoute } : {}),
            ...(composed.setup ? { setup: composed.setup } : {}),
        });
        this.modelResolver.setSessionId(key, childId);
        const oldHandle = handleOf(record);
        const oldAgent = agentOf(record);
        setForkedSession(record, childId, created);
        this.attachPrompt(created.agent, scopeOf(record));
        this.pinChatPermission(created.agent, this.logger);
        record.agentPreset = composed.agentPreset;
        record.lastActivity = Date.now();
        void this.host.attachSessionToWorkspace(childId, this.workspaceDir());
        this.questionChannel?.cancelPending(key);
        this.approvalChannel?.cancelPending(key);
        this.releasePrompt(oldAgent);
        void oldHandle.dispose().catch(() => { });
        this.logger.info(`session rebuilt via fork: key=${key} preset=${composed.agentPreset ?? 'none'} sessionId=${childId}`);
        return 'fork';
    }
    pinChatPermission(agent, logger = this.logger) {
        try {
            const pp = this.host.permissionPresets();
            const session = agent?.session;
            if (!pp?.apply || !session) return;
            const name = String(process.env.QQBOT_PERMISSION_PRESET || 'read-only').trim() || 'read-only';
            pp.apply(session, name, (policy) => {
                try { this.host.approval()?.setPolicy?.(agent, policy); } catch {  }
            });
            logger?.info?.(`[perm] 会话权限档 → ${name}`);
        } catch (err) {
            logger?.warn?.(`[perm] 钉权限档失败（保持默认）：${err instanceof Error ? err.message : String(err)}`);
        }
    }
    clearModelOverride(scope, peerId) {
        const key = this.sessionKey(scope, peerId);
        this.modelResolver.clearOverride(key);
        this.modelResolver.clearSessionId(key);
    }
    async listAvailableModels() {
        return this.modelResolver.listModels();
    }
    listProviders() {
        return this.modelResolver.listProviders();
    }
    getSessionRecord(scope, peerId) {
        return this.sessions.get(this.sessionKey(scope, peerId));
    }
    getStatus(scope, peerId) {
        const record = this.getSessionRecord(scope, peerId);
        const route = this.getEffectiveModel(scope, peerId);
        return {
            active: !!record,
            sessionId: sessionIdOf(record),
            provider: route?.provider,
            model: route?.model,
            preset: record?.agentPreset,
            lastActivity: record?.lastActivity,
            messageCount: this.countMessages(record),
        };
    }
    getTokenUsage(scope, peerId) {
        const record = this.getSessionRecord(scope, peerId);
        const stats = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
        if (!record)
            return stats;
        const events = this.host.sessionEvents(agentOf(record).session);
        if (!events)
            return stats;
        for (const event of events) {
            if (event.type !== 'assistant/message')
                continue;
            const u = event.data?.usage ?? event.usage;
            if (!u)
                continue;
            stats.input += u.inputTokens ?? u.input ?? 0;
            stats.output += u.outputTokens ?? u.output ?? 0;
            stats.cacheRead += u.cacheReadTokens ?? u.cacheRead ?? 0;
            stats.cacheWrite += u.cacheWriteTokens ?? u.cacheWrite ?? 0;
        }
        return stats;
    }
    exportMarkdown(scope, peerId) {
        const record = this.getSessionRecord(scope, peerId);
        if (!record)
            return '';
        const events = this.host.sessionEvents(agentOf(record).session);
        if (!events || events.length === 0)
            return '';
        const lines = [`# QQ 会话导出\n`, `> session: ${sessionIdOf(record)}\n`];
        for (const event of events) {
            if (event.type === 'user/message') {
                const text = extractMessageText(messageOf(event));
                if (text)
                    lines.push(`## 用户\n\n${text}\n`);
            }
            else if (event.type === 'assistant/message') {
                const text = extractMessageText(messageOf(event));
                if (text)
                    lines.push(`## 助手\n\n${text}\n`);
            }
        }
        return lines.join('\n');
    }
    countMessages(record) {
        if (!record)
            return 0;
        const events = this.host.sessionEvents(agentOf(record).session);
        if (!events)
            return 0;
        let count = 0;
        for (const event of events) {
            if (event.type === 'user/message' || event.type === 'assistant/message') {
                count += 1;
            }
        }
        return count;
    }
    sessionKey(scope, peerId) {
        return `qqbot:${this.config.appId}:${scope}:${peerId}`;
    }
    currentSessionId(sessionKey) {
        return this.modelResolver.getSessionId(sessionKey) ?? legacyDerivedSessionId(sessionKey);
    }
    persistSessionId(sessionKey, sessionId) {
        if (this.modelResolver.getSessionId(sessionKey) !== sessionId) {
            this.modelResolver.setSessionId(sessionKey, sessionId);
        }
    }
    async composePreset(presetId) {
        const presets = this.getPresetsService();
        if (!presets)
            throw new Error(`im-qqbot: agentPresets service unavailable — 已拒绝回落（fail-closed）`);
        try {
            const resolved = await presets.resolve(presetId);
            if (resolved.broken !== undefined)
                throw new Error(`preset ${presetId ?? '(default)'} broken: ${String(resolved.broken)}`);
            const resolvedId = resolved.id;
            return {
                agentPreset: resolvedId,
                setup: async (agentCtx) => {
                    await presets.mount(agentCtx, resolvedId);
                },
            };
        }
        catch (err) {
            this.logger.error(`im-qqbot: preset ${presetId ?? '(default)'} unavailable: ${err instanceof Error ? err.message : String(err)} — 已拒绝回落（fail-closed）`);
            throw new Error(`im-qqbot: preset unavailable (${presetId}) — fail-closed`);
        }
    }
    acquireProactiveSession(scope, peerId) {
        const key = this.sessionKey(scope, peerId);
        if (this.disposed)
            return { ok: false, reason: 'disposed' };
        if (this.inflight.has(key) || this.reopening.has(key) || this.disposing.has(key) || this.existingLocks?.has(key))
            return { ok: false, reason: 'rotating' };
        const existing = this.sessions.get(key);
        if (!existing)
            return { ok: false, reason: 'no-active-session' };
        try {
            if (this.isSessionArchived(sessionIdOf(existing)))
                return { ok: false, reason: 'archived' };
        }
        catch {  }
        const status = existing.agent?.status;
        if (status !== undefined && status !== 'idle')
            return { ok: false, reason: 'busy' };
        existing.lastActivity = Date.now();
        return { ok: true, record: existing };
    }
    async getOrCreate(scope, peerId, senderId, replyTarget) {
        const key = this.sessionKey(scope, peerId);
        if (this.disposed)
            throw this.disposedError();
        const disposing = this.disposing.get(key);
        if (disposing !== undefined) {
            await this.waitAtMost(disposing, DISPOSAL_WAIT_MAX_MS, `session release (key=${key})`);
            if (this.disposed)
                throw this.disposedError();
        }
        const existing = this.sessions.get(key);
        if (existing) {
            let rotatedGate = null;
            const kept = await this.runKeyExclusive(key, async () => {
                if (this.disposed || this.sessions.get(key) !== existing)
                    return undefined;
                if (this.isSessionArchived(sessionIdOf(existing))) {
                    await this.rotateArchivedRecord(existing);
                    let release;
                    const gate = new Promise((resolve) => { release = resolve; });
                    rotatedGate = gate;
                    this.reopening.set(key, { gate, release });
                    return undefined;
                }
                //   #proactive 会话续的一轮，不参与主会话（也不参与它自己）的跨天 / 静默 / 强制轮切判断。
                if (isProactiveTurn(existing, key)) {
                    if (this.disposed || this.sessions.get(key) !== existing)
                        return undefined;
                    existing.replyTarget = replyTarget;
                    existing.lastActivity = Date.now();
                    return existing;
                }
                const persisted = Number(readTurnCounts()[key] || 0) || 0;
                const __nextMsgCount = Math.max(Number(msgCountOf(existing) || 0) || 0, persisted) + 1;
                setMsgCount(existing, __nextMsgCount);
                writeTurnCount(key, __nextMsgCount);
                if (!(await this.maybeRotate(existing))) {
                    if (this.disposed || this.sessions.get(key) !== existing)
                        return undefined;
                    existing.replyTarget = replyTarget;
                    existing.lastActivity = Date.now();
                    void this.maybeConsolidate(existing)
                        .catch((e) => this.logger.warn('[memory] 周期巩固失败（已忽略）: ' + (e instanceof Error ? e.message : String(e))));
                    return existing;
                }
                let release;
                const gate = new Promise((resolve) => { release = resolve; });
                rotatedGate = gate;
                this.reopening.set(key, { gate, release });
                return undefined;
            });
            if (kept)
                return kept;
            if (rotatedGate) {
                try {
                    if (this.disposed)
                        throw this.disposedError();
                    return await this.openViaSingleflight(key, scope, peerId, senderId, replyTarget);
                }
                finally {
                    const cur = this.reopening.get(key);
                    if (cur && cur.gate === rotatedGate) {
                        this.reopening.delete(key);
                        try { cur.release(); } catch {  }
                    }
                }
            }
            if (this.disposed)
                throw this.disposedError();
        }
        return await this.openViaSingleflight(key, scope, peerId, senderId, replyTarget);
    }
    async openViaSingleflight(key, scope, peerId, senderId, replyTarget) {
        const pending = this.inflight.get(key);
        if (pending) {
            const shared = await pending;
            if (this.disposed)
                throw this.disposedError();
            if (shared === undefined)
                return this.getOrCreate(scope, peerId, senderId, replyTarget);
            shared.replyTarget = replyTarget;
            shared.lastActivity = Date.now();
            return shared;
        }
        const epoch = this.epochs.current(key);
        const task = this.openSession(key, scope, peerId, senderId, replyTarget, epoch);
        this.inflight.set(key, task);
        let opened;
        try {
            opened = await task;
        }
        finally {
            if (this.inflight.get(key) === task)
                this.inflight.delete(key);
        }
        if (opened === undefined) {
            if (this.disposed)
                throw this.disposedError();
            return this.getOrCreate(scope, peerId, senderId, replyTarget);
        }
        return opened;
    }
    recordOpenStage(key, sessionId, stage, ms, info = {}) {
        try {
            const rawThreshold = Number(process.env.QQBOT_OPEN_STAGE_SLOW_MS ?? 2000);
            const threshold = Number.isFinite(rawThreshold) && rawThreshold >= 0 ? rawThreshold : 2000;
            const duration = Number.isFinite(ms) && ms >= 0 ? ms : 0;
            const slow = duration >= threshold;
            const debug = this.config?.debug === true || String(process.env.QQBOT_OPEN_STAGE_DEBUG ?? '').trim() === '1';
            if (!slow && !debug)
                return;
            const rounded = Math.round(duration * 10) / 10;
            const sid = String(sessionId || '-');
            const failed = info.ok === false;
            try {
                this.logger.warn(`[open-stage]${slow ? ' slow' : ''} key=${key} id=${sid} stage=${stage} ms=${rounded}${failed ? ' failed' : ''}`);
            }
            catch {  }
            if (String(process.env.QQBOT_INBOUND_TRACE ?? '1').trim() === '0')
                return;
            try {
                const rawFile = String(process.env.QQBOT_INBOUND_TRACE_FILE ?? '').trim();
                const home = process.env.USERPROFILE || process.env.HOME || '.';
                const file = rawFile || path.join(home, '.dsh-qqbot', 'inbound-trace.jsonl');
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.appendFileSync(file, JSON.stringify({
                    t: new Date().toISOString(),
                    ev: 'open-stage',
                    kind: 'stage',
                    id: sid,
                    stage: String(stage),
                    ms: rounded,
                    slow,
                    ok: !failed,
                    peer: String(key ?? '').slice(-8),
                }) + '\n', 'utf8');
            }
            catch {  }
        }
        catch {  }
    }
    async timeOpenStage(key, sessionId, stage, work) {
        const started = performance.now();
        let ok = true;
        try {
            return await work();
        }
        catch (err) {
            ok = false;
            throw err;
        }
        finally {
            this.recordOpenStage(key, typeof sessionId === 'function' ? sessionId() : sessionId, stage, performance.now() - started, { ok });
        }
    }
    async openSession(key, scope, peerId, senderId, replyTarget, epoch = this.epochs.current(key)) {
        const __openStartedAt = performance.now();
        let __openSid = '';
        let __openOk = false;
        try {
        if (this.disposed)
            throw this.disposedError();
        const route = this.modelResolver.getEffectiveRoute(key);
        let candidateIsLegacy = this.modelResolver.getSessionId(key) === undefined;
        let sessionId = SessionId(this.currentSessionId(key));
        __openSid = String(sessionId);
        const __coldStartedAt = performance.now();
        {
            if (!isProactiveSessionKey(key)) {
            const home = process.env.USERPROFILE || '.';
            const activeState = lastActiveState(home);
            const dayState = rotateDayState(home);
            const today = localDayKey();
            const now = Date.now();
            const prev = Number(activeState.map[key] ?? 0) || 0;
            const lastDay0 = dayState.map[key];
            let forced = false;
            try {
                const ff = path.join(home, '.dsh-qqbot', 'force-rotate');
                if (fs.existsSync(ff)) { forced = true; try { fs.unlinkSync(ff); } catch {  } }
            } catch {  }
            const quietMs = Number(process.env.QQBOT_ROTATE_QUIET_MS ?? 1800000);
            const dailyEnabled = String(process.env.QQBOT_ROTATE_DAILY ?? '1') !== '0';
            const decision = decideColdStartRotate({ now, today, lastDay: lastDay0, prevActive: prev, quietMs, dailyEnabled, forced });
            const { dayChanged, quiet, reason, idleMin, rotate } = decision;
            activeState.set(key, now);
            dayState.set(key, today);
            if (rotate) {
                this.modelResolver.setSessionId(key, mintSessionId());
                candidateIsLegacy = false;
                sessionId = SessionId(this.currentSessionId(key));
                __openSid = String(sessionId);
                writeTurnCount(key, 0);
                this.logger.info(`cold-start rotate before resume: key=${key} reason=${reason} idleMin=${idleMin}`);
                try {
                    fs.appendFileSync(path.join(home, '.dsh-qqbot', 'rotate-history.jsonl'), JSON.stringify({
                        at: new Date(now).toISOString(), key, reason, dayChanged, quiet, idleMin, forced, coldStart: true,
                    }) + '\n', 'utf8');
                } catch {  }
            }
            }
        }
        this.recordOpenStage(key, __openSid, 'coldStart', performance.now() - __coldStartedAt, { ok: true });
        try {
            if (await this.timeOpenStage(key, () => __openSid, 'archiveProbe', () => this.isSessionArchived(sessionId))) {
                sessionId = SessionId(mintSessionId());
                __openSid = String(sessionId);
                candidateIsLegacy = false;
                this.persistSessionId(key, sessionId);
                this.logger.info(`openSession: 候选会话已归档，改用新铸 id ${sessionId}`);
            }
        } catch {  }
        if (this.disposed)
            throw this.disposedError();
        this.logger.info(`getOrCreate: key=${key} route=${route ? `${route.provider}/${route.model}` : 'host-default'} sessionId=${sessionId}`);
        let agent;
        let handle;
        let agentPreset;
        const live = this.agents.get(sessionId);
        if (live) {
            agent = live;
            this.persistSessionId(key, sessionId);
            this.logger.info(`reusing live agent: key=${key}`);
        }
        else {
            if (this.disposed)
                throw this.disposedError();
            const persistedPreset = await this.timeOpenStage(key, () => __openSid, 'preset.stat', () => this.resolvePersistedPreset(sessionId));
            const presetId = persistedPreset ?? this.getEffectivePresetByKey(key);
            if (this.disposed)
                throw this.disposedError();
            const composed = await this.timeOpenStage(key, () => __openSid, 'preset.compose', () => this.composePreset(presetId));
            if (this.disposed)
                throw this.disposedError();
            agentPreset = composed.agentPreset;
            try {
                const resumeRoute = this.modelResolver.getResumeRoute(key);
                const resumed = await this.timeOpenStage(key, () => __openSid, 'resume', () => this.resumeWithOwnershipRetry({
                    resumeSessionId: sessionId,
                    ...(resumeRoute ? { agentOptions: resumeRoute } : {}),
                    ...(composed.setup ? { setup: composed.setup } : {}),
                }));
                agent = resumed.agent;
                handle = resumed;
                this.pinChatPermission(agent, this.logger);
                this.logger.info(`resumed session: key=${key} preset=${agentPreset ?? 'none'} route=${resumeRoute ? `${resumeRoute.provider}/${resumeRoute.model}` : 'session-own'}`);
            }
            catch (err) {
                if (this.disposed)
                    throw this.disposedError();
                if (classifySessionError(err) === 'session-busy')
                    throw err;
                if (!(await this.mayCreateAfterResumeFailure(key, sessionId, err)))
                    throw err;
                sessionId = this.resolveCreateId(key, sessionId, candidateIsLegacy);
                __openSid = String(sessionId);
                const created = await this.timeOpenStage(key, () => __openSid, 'create', () => this.agents.create({
                    sessionId,
                    meta: {
                        cwd: this.workspaceDir(),
                        ...(agentPreset ? { agentPreset } : {}),
                    },
                    ...(route ? { agentOptions: route } : {}),
                    ...(composed.setup ? { setup: composed.setup } : {}),
                }));
                agent = created.agent;
                handle = created;
                this.pinChatPermission(agent, this.logger);
                this.logger.info(`created new session: key=${key} sessionId=${sessionId} preset=${agentPreset ?? 'none'}`);
            }
        }
        if (this.disposed) {
            if (!live) {
                try { await handle?.dispose?.(); } catch {  }
            }
            this.logger.info(`openSession discarded: manager disposed key=${key} epoch=${epoch}`);
            throw this.disposedError();
        }
        if (!this.epochs.isCurrent(key, epoch)) {
            if (!live) {
                try { await handle?.dispose?.(); } catch {  }
            }
            this.logger.info(`openSession discarded: superseded by /new key=${key} epoch=${epoch}→${this.epochs.current(key)}`);
            return undefined;
        }
        if (!live)
            this.persistSessionId(key, sessionId);
        const record = {
            sessionKey: key,
            sessionId,
            agent,
            handle: handle ?? { agent, dispose: async () => { } },
            replyTarget,
            scope,
            peerId,
            senderId,
            lastActivity: Date.now(),
            agentPreset,
        };
        this.attachPrompt(agent, scope);
        this.sessions.set(key, record);
        void this.host.attachSessionToWorkspace(sessionId, this.workspaceDir());
        __openOk = true;
        return record;
        }
        finally {
            this.recordOpenStage(key, __openSid, 'total', performance.now() - __openStartedAt, { ok: __openOk });
        }
    }
    async resumeWithOwnershipRetry(options) {
        for (let attempt = 0;; attempt += 1) {
            try {
                return await this.agents.resume(options);
            }
            catch (err) {
                if (!isSessionOwnedError(err))
                    throw err;
                const delay = RESUME_OWNERSHIP_RETRY_DELAYS_MS[attempt];
                if (delay === undefined) {
                    this.logger.warn(`resume still blocked by an active write handle after retries: sessionId=${String(options.resumeSessionId)}`);
                    throw new SessionBusyError(String(options.resumeSessionId), { cause: err });
                }
                this.logger.warn(`resume blocked by an active write handle, retrying in ${delay}ms `
                    + `(attempt ${attempt + 1}/${RESUME_OWNERSHIP_RETRY_DELAYS_MS.length}): ${errorText(err)}`);
                await new Promise((resolve) => setTimeout(resolve, delay));
            }
        }
    }
    async mayCreateAfterResumeFailure(key, sessionId, resumeError) {
        const context = `key=${key} sessionId=${sessionId} resumeErr=${errorText(resumeError)}`;
        let exists;
        try {
            exists = await this.host.sessionExists(sessionId);
        }
        catch (probeError) {
            this.logger.warn(`refusing to recreate session, existence unknown: ${context} probeErr=${errorText(probeError)}`);
            return false;
        }
        if (exists === true) {
            this.logger.warn(`refusing to recreate existing session: ${context}`);
            return false;
        }
        if (exists === undefined) {
            this.logger.warn(`creating session without existence check (host lacks sessionPersistence.stat): ${context}`);
        }
        return true;
    }
    resolveCreateId(key, candidate, candidateIsLegacy) {
        const latest = this.modelResolver.getSessionId(key);
        if (latest !== undefined && latest !== candidate) {
            this.logger.info(`adopting concurrently written session id: key=${key} sessionId=${latest}`);
            return SessionId(latest);
        }
        if (candidateIsLegacy) {
            const minted = SessionId(mintSessionId());
            this.logger.info(`migrated to minted session id: key=${key} sessionId=${minted}`);
            return minted;
        }
        return candidate;
    }
    findBySessionId(sessionId) {
        for (const record of this.sessions.values()) {
            if (sessionIdOf(record) === sessionId)
                return record;
        }
        return undefined;
    }
    isSessionArchived(sessionId) {
        try {
            return this.host.isSessionArchived(sessionId) === true;
        }
        catch {
            return false;
        }
    }
    shouldNotifyFailure(scope, peerId, kind) {
        const key = this.sessionKey(scope, peerId);
        const now = Date.now();
        const last = this.failureNoticeAt.get(key);
        if (last !== undefined && last.kind === kind && now - last.at < FAILURE_NOTICE_REPEAT_MS)
            return false;
        this.failureNoticeAt.set(key, { kind, at: now });
        return true;
    }
    async unarchive(scope, peerId) {
        const key = this.sessionKey(scope, peerId);
        const sessionId = this.sessions.get(key)?.sessionId ?? this.modelResolver.getSessionId(key);
        if (sessionId === undefined)
            return 'no-session';
        if (!this.host.isSessionArchived(sessionId))
            return 'not-archived';
        if (!await this.host.unarchiveSession(sessionId)) {
            this.logger.warn(`unarchive failed (host capability missing or call failed): sessionId=${sessionId}`);
            return 'failed';
        }
        this.logger.info(`session unarchived from QQ: sessionId=${sessionId}`);
        return 'ok';
    }
    assertSessionNotArchived(sessionId) {
        if (!this.host.isSessionArchived(sessionId))
            return;
        this.logger.warn(`session is archived, refusing to deliver: sessionId=${sessionId}`);
        throw new SessionArchivedError(sessionId);
    }
    async rotateArchivedRecord(record) {
        const key = sessionKeyOf(record);
        const oldSessionId = sessionIdOf(record);
        const home = process.env.USERPROFILE || '.';
        const __proactiveExempt = isProactiveTurn(record, key);
        this.logger.info(`session archived: auto-opening new session key=${key} oldSessionId=${oldSessionId}`);
        this.epochs.bump(key);
        this.sessions.delete(key);
        try {
            this.modelResolver.setSessionId(key, mintSessionId());
        }
        catch (e) {
            this.logger.warn(`archived escape persist new session id failed: key=${key} err=${errorText(e)}`);
        }
        if (!__proactiveExempt) {
            writeTurnCount(key, 0);
            try { rotateDayState(home).set(key, localDayKey()); } catch {  }
        }
        try { resetInjectOnce(peerIdOf(record)); } catch {  }
        try {
            const snap = turnsOf(record).slice(-3);
            const last = String(lastHumanTextOf(record) ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
            if (last) handleEvicted({ key, sessionId: oldSessionId, last, recent: snap });
        } catch {  }
        try {
            const dg = buildRotateDigest(turnsOf(record));
            const memo = imageMemoLine(peerIdOf(record));
            const body = [memo, dg].filter(Boolean).join('；');
            if (body && writeSessionDigest(key, body) === false)
                this.logger.warn(`[digest] 归档逃生摘要写入失败（继续换新会话）: key=${key}`);
        } catch {  }
        try {
            const turnsSnap = turnsOf(record);
            void consolidateSession(record, turnsSnap)
                .then((r) => {
                    const n = Number(r?.added ?? 0);
                    if (n > 0) this.logger.info(`[memory] 归档逃生巩固 +${n} 行（${(r.kinds ?? []).join('/') || '—'}）key=${key}`);
                })
                .catch((e) => this.logger.warn('[memory] 归档逃生巩固失败（已忽略）: ' + (e instanceof Error ? e.message : String(e))));
        } catch (e) {
            this.logger.warn('[memory] 归档逃生巩固失败（已忽略）: ' + (e instanceof Error ? e.message : String(e)));
        }
        if (!__proactiveExempt) {
            try {
                fs.mkdirSync(path.join(home, '.dsh-qqbot'), { recursive: true });
                fs.writeFileSync(path.join(home, '.dsh-qqbot', 'rotate-state.json'),
                    JSON.stringify({ at: new Date().toISOString(), key, archived: true, willRotate: true, reason: 'archived', oldSessionId }), 'utf8');
                fs.appendFileSync(path.join(home, '.dsh-qqbot', 'rotate-history.jsonl'), JSON.stringify({
                    at: new Date().toISOString(), key, reason: 'archived', archived: true, forced: false, dayChanged: false, quiet: false, oldSessionId,
                }) + '\n', 'utf8');
            } catch {  }
        }
        try { this.releasePrompt(agentOf(record)); } catch {  }
        try { this.questionChannel?.cancelPending(key); } catch {  }
        try { this.approvalChannel?.cancelPending(key); } catch {  }
        try { agentOf(record).cancel({ kind: 'user' }); } catch {  }
        try { await handleOf(record)?.dispose?.(); } catch {  }
        this.logger.info(`${__proactiveExempt ? 'session archived-recover (proactive, rotation exempt)' : 'session rotate'}: key=${key} reason=archived oldSessionId=${oldSessionId} (archived session kept)`);
    }
    async ensureDeliverable(record) {
        if (!record)
            return record;
        const key = sessionKeyOf(record);
        if (!this.isSessionArchived(sessionIdOf(record)))
            return record;
        await this.runKeyExclusive(key, async () => {
            if (this.disposed || this.sessions.get(key) !== record)
                return;
            if (!this.isSessionArchived(sessionIdOf(record)))
                return;
            await this.rotateArchivedRecord(record);
        });
        if (this.disposed)
            throw this.disposedError();
        const fresh = await this.getOrCreate(scopeOf(record), peerIdOf(record), record.senderId, record.replyTarget);
        if (fresh && fresh !== record && this.sessions.get(key) === fresh) {
            record.sessionId = fresh.sessionId;
            record.agent = fresh.agent;
            record.handle = fresh.handle;
            record.agentPreset = fresh.agentPreset;
            record.lastActivity = fresh.lastActivity;
            this.sessions.set(key, record);
            return record;
        }
        if (this.sessions.get(key) === record)
            return record;
        return fresh ?? this.sessions.get(key) ?? record;
    }
    deliveryAddress(sessionId) {
        const existing = this.findBySessionId(sessionId);
        if (existing)
            return existing.replyTarget;
        const key = this.modelResolver.findSessionKey(sessionId);
        if (key === undefined || this.sessions.has(key))
            return undefined;
        const parsed = this.parseSessionKey(key);
        if (parsed === undefined)
            return undefined;
        return { scope: parsed.scope, targetId: parsed.peerId };
    }
    parseSessionKey(key) {
        const match = /^qqbot:([^:]+):(c2c|group):(.+)$/.exec(key);
        if (match === null || match[1] !== this.config.appId)
            return undefined;
        const scope = match[2];
        const peerId = match[3];
        if ((scope !== 'c2c' && scope !== 'group') || peerId === undefined || peerId === '')
            return undefined;
        return { scope, peerId };
    }
    findByAgent(agent) {
        for (const record of this.sessions.values()) {
            if (agentOf(record) === agent)
                return record;
        }
        return undefined;
    }
    async remove(scope, peerId) {
        const key = this.sessionKey(scope, peerId);
        this.epochs.bump(key);
        const record = this.sessions.get(key);
        this.modelResolver.setSessionId(key, mintSessionId());
        writeTurnCount(key, 0);
        try { this.questionChannel?.cancelPending(key); } catch {  }
        try { this.approvalChannel?.cancelPending(key); } catch {  }
        if (!record)
            return;
        this.sessions.delete(key);
        this.releasePrompt(agentOf(record));
        agentOf(record).cancel({ kind: 'user' });
        await handleOf(record).dispose().catch(() => { });
        this.logger.info(`session removed: key=${key}`);
    }
    workspaceCache;
    workspaceDir() {
        if (this.workspaceCache)
            return this.workspaceCache;
        const dir = resolveAgentCwd(this.config.cwd);
        mkdirSync(dir, { recursive: true });
        this.workspaceCache = dir;
        return dir;
    }
    async compact(scope, peerId, revive) {
        const key = this.sessionKey(scope, peerId);
        let record = this.sessions.get(key);
        if (!record) {
            if (!revive)
                return { ok: false, reason: 'no-session' };
            try {
                record = await this.getOrCreate(scope, peerId, revive.senderId, revive.replyTarget);
            }
            catch (err) {
                const kind = classifySessionError(err);
                if (kind === 'session-archived')
                    return { ok: false, reason: 'archived' };
                if (kind === 'session-busy')
                    return { ok: false, reason: 'in-use' };
                throw err;
            }
        }
        if (agentOf(record).status !== 'idle')
            return { ok: false, reason: 'busy' };
        const compaction = (await this.host.serviceFor(agentOf(record), 'compaction')
            ?? this.host.globalService('compaction'));
        if (!compaction)
            return { ok: false, reason: 'unavailable' };
        const route = this.modelResolver.getEffectiveRoute(key);
        const agentCtx = {
            session: agentOf(record).session,
            options: { provider: route?.provider, model: route?.model },
            runMaintenance: agentOf(record).runMaintenance.bind(agentOf(record)),
        };
        try {
            const result = await compaction.compactNow(agentCtx, new AbortController().signal);
            if (result === null)
                return { ok: true, shadowed: 0, tokens: 0 };
            return { ok: true, shadowed: result.shadowedSeqs.length, tokens: result.shadowedTokenCount };
        }
        catch (err) {
            const code = err?.code;
            if (code === 'summary') {
                return { ok: true, shadowed: 0, tokens: 0 };
            }
            if (code !== undefined && code in COMPACTION_ERROR_HINTS) {
                this.logger.debug(`compact declined: key=${key} code=${code}`);
                return { ok: false, reason: 'failed', message: COMPACTION_ERROR_HINTS[code] };
            }
            const message = err instanceof Error ? err.message : String(err);
            this.logger.warn(`compact failed: key=${key} err=${message}`);
            return { ok: false, reason: 'failed', message };
        }
    }
    async maybeConsolidate(record) {
        try {
            if (process.env.QQBOT_MEMORY === '0') { memLog({ ev: 'maybe', reason: 'disabled' }); return false; }
            const every = Math.max(5, Number(process.env.QQBOT_MEMORY_EVERY ?? 20) || 20);
            const n = Number(msgCountOf(record) ?? 0) || 0;
            if (!n || n % every !== 0) return false;
            const turns = turnsOf(record);
            if (!turns.length) {
                const sess = agentOf(record)?.session;
                const evs = eventsOf(sess);
                const via = Array.isArray(sess?.events) ? 'session.events(array)'
                    : (typeof sess?.snapshotEvents === 'function' ? 'snapshotEvents()'
                        : (typeof sess?.ownEvents === 'function' ? 'ownEvents()' : 'none'));
                memLog({ ev: 'maybe', reason: 'turns-empty', n, every, sessionId: sessionIdOf(record) ?? '', events: evs.length, via, types: evs.slice(0, 5).map((e) => e?.type ?? '?').join(','), scope: scopeOf(record) ?? '', peerId: String(peerIdOf(record) ?? '') });
                this.logger.warn(`[memory] 周期巩固跳过：turns 空（events 取不到 · n=${n}/${every} · sessionId=${sessionIdOf(record) ?? '?'}）`);
                return false;
            }
            const r = await consolidateSession(record, turns);
            const added = Number(r?.added ?? 0);
            const tomb = Number(r?.tomb ?? 0);
            if (added === 0) {
                memLog({ ev: 'maybe', reason: 'zero', n, turns: turns.length, kinds: (r?.kinds ?? []).join('/'), scope: scopeOf(record) ?? '' });
                this.logger.warn(`[memory] 周期巩固 0 行（turns=${turns.length} · kinds=${JSON.stringify(r?.kinds ?? [])} · n=${n}）`);
            }
            else {
                this.logger.info(`[memory] 周期巩固 +${added} 行${tomb ? ` · 墓碑 ${tomb}` : ''}（n=${n}/${every}）`);
            }
            return true;
        }
        catch (e) {
            try {
                memLog({ ev: 'maybe', reason: 'error', err: e instanceof Error ? e.message : String(e), n: msgCountOf(record) ?? -1 });
                this.logger.warn(`[memory] 周期巩固失败：${e instanceof Error ? e.message : String(e)}（n=${msgCountOf(record) ?? '?'}）`);
            }
            catch {  }
            return false;
        }
    }

    async maybeRotate(record) {
        try {
            if (isProactiveTurn(record)) return false;
            const home = process.env.USERPROFILE || '.';
            const readNum = (file, fallback) => {
                try {
                    const f = path.join(home, '.dsh-qqbot', file);
                    if (fs.existsSync(f)) { const v = Number(fs.readFileSync(f, 'utf8').trim()); if (v > 0) return v; }
                } catch {  }
                return fallback;
            };
            const turnsMem = countTurns(agentOf(record)?.session, { only: 'user' });
            const turnsDisk = Number(readTurnCounts()[sessionKeyOf(record)] || 0) || 0;
            const turns = Math.max(turnsMem, turnsDisk, Number(msgCountOf(record) || 0) || 0);

            let ctx = 0;
            let src = 'none';
            const sess = agentOf(record)?.session;
            const cp = sess?.rows?.contextPressure?.val || sess?.contextPressure || null;
            if (cp) {
                ctx = Number(cp.pressureTokens ?? 0) || Number(cp.surfaceTokens ?? 0) || 0;
                src = 'contextPressure';
            }
            if (!ctx) {
                const events = eventsOf(sess);
                for (let k = events.length - 1; k >= 0; k -= 1) {
                    const u = events[k]?.usage || events[k]?.data?.usage;
                    if (!u) continue;
                    const v = Number(u.inputTokens ?? u.input ?? 0) + Number(u.cacheReadTokens ?? u.cacheRead ?? 0);
                    if (v > 0) { ctx = v; src = 'events.usage'; break; }
                }
            }


            let forced = false;
            try {
                const ff = path.join(home, '.dsh-qqbot', 'force-rotate');
                if (fs.existsSync(ff)) { forced = true; try { fs.unlinkSync(ff); } catch {  } }
            } catch {  }
            let archived = false;
            try { archived = this.isSessionArchived(sessionIdOf(record)) || this.isSessionArchived(this.currentSessionId(sessionKeyOf(record))); } catch {  }
            const dayState = rotateDayState(home);
            const today = localDayKey();
            let lastDay = dayState.map[sessionKeyOf(record)];
            if (lastDay === undefined) { dayState.set(sessionKeyOf(record), today); lastDay = today; }
            const dayChanged = String(process.env.QQBOT_ROTATE_DAILY ?? '1') !== '0'
                && lastDay !== today;
            const quietMs = Number(process.env.QQBOT_ROTATE_QUIET_MS ?? 1800000);
            const activeState = lastActiveState(home);
            const prevActive = Number(activeState.map[sessionKeyOf(record)] ?? 0) || 0;
            const sinceLast = prevActive > 0 ? Date.now() - prevActive : 0;
            const quiet = quietMs > 0 && sinceLast >= quietMs;
            activeState.set(sessionKeyOf(record), Date.now());
            const willRotate = forced || archived || dayChanged || quiet;
            const willRotateReason = forced ? 'forced' : archived ? 'archived' : dayChanged ? 'day-changed'
                : quiet ? 'quiet' : 'none';
            this.logger.info(`session rotate check: turns=${turns} ctx=${ctx}(${src}) dayChanged=${dayChanged} quiet=${quiet}(idle=${Math.round(sinceLast / 60000)}min/${Math.round(quietMs / 60000)}min) → ${willRotate ? 'ROTATE:' + willRotateReason : 'keep'}`);
            try {
                fs.mkdirSync(path.join(home, '.dsh-qqbot'), { recursive: true });
                fs.writeFileSync(path.join(home, '.dsh-qqbot', 'rotate-state.json'),
                    JSON.stringify({ at: new Date().toISOString(), key: sessionKeyOf(record), turns, ctx, src, archived, forced, dayChanged, quiet, idleMin: Math.round(sinceLast / 60000), quietMs, lastDay: dayState.map[sessionKeyOf(record)] ?? null, today, willRotate, reason: willRotateReason }), 'utf8');
            } catch {  }
            if (!willRotate) return false;

            const key = sessionKeyOf(record);
            this.logger.info(`session rotate: key=${key} reason=${willRotateReason} turnsUser=${turns} ctx=${ctx} idle=${Math.round(sinceLast / 60000)}min`);
            try {
                const snap = turnsOf(record).slice(-3);
                const last = String(lastHumanTextOf(record) ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
                if (last) handleEvicted({ key, sessionId: sessionIdOf(record), last, recent: snap });
            } catch {  }
            try {
                const dg = buildRotateDigest(turnsOf(record));
                try { resetInjectOnce(peerIdOf(record)); } catch {  }
                const memo = imageMemoLine(peerIdOf(record));
                const body = [memo, dg].filter(Boolean).join('；');
                if (body && writeSessionDigest(key, body) === false)
                    this.logger.warn(`[digest] 轮切摘要写入失败（继续轮转）: key=${key}`);
            } catch {  }
            try {
                const histFile = path.join(home, '.dsh-qqbot', 'rotate-history.jsonl');
                fs.appendFileSync(histFile, JSON.stringify({
                    at: new Date().toISOString(), key, reason: willRotateReason,
                    dayChanged, quiet, idleMin: Math.round(sinceLast / 60000), forced, archived, turns, ctx, src,
                }) + '\n', 'utf8');
            } catch {  }
            try {
                const turnsSnap = turnsOf(record);
                void consolidateSession(record, turnsSnap)
                    .then((r) => {
                        const n = Number(r?.added ?? 0);
                        if (n > 0) this.logger.info(`[memory] 轮转前巩固 +${n} 行（${(r.kinds ?? []).join('/') || '—'}）turnsDialog=${turnsSnap.length}（送巩固的快照条数，末 40 截断）key=${key}`);
                    })
                    .catch((e) => this.logger.warn('[memory] 轮转前巩固失败（已忽略）: ' + (e instanceof Error ? e.message : String(e))));
            } catch (e) {
                this.logger.warn('[memory] 轮转前巩固失败（已忽略）: ' + (e instanceof Error ? e.message : String(e)));
            }
            this.sessions.delete(key);
            writeTurnCount(key, 0);   
            try { rotateDayState(home).set(sessionKeyOf(record), localDayKey()); } catch {  }
            this.releasePrompt(agentOf(record));
            try { this.questionChannel?.cancelPending(key); } catch {  }
            try { this.approvalChannel?.cancelPending(key); } catch {  }
            try { agentOf(record).cancel({ kind: 'user' }); } catch {  }
            try { await handleOf(record)?.dispose?.(); } catch {  }
            try { this.modelResolver.setSessionId(key, mintSessionId()); }
            catch (e) { this.logger.warn(`rotate persist new session id failed: key=${key} err=${errorText(e)}`); }
            return true;
        } catch (e) {
            this.logger.warn(`maybeRotate failed: ${e instanceof Error ? e.message : String(e)}`);
            return false;
        }
    }

    async disposeAll() {
        this.disposed = true;
        this.evictor.dispose();
        const records = [...this.sessions.values()];
        this.sessions.clear();
        for (const record of records) {
            this.releasePrompt(agentOf(record));
            agentOf(record).cancel({ kind: 'user' });
        }
        for (const record of records) {
            try {
                const dg = buildRotateDigest(turnsOf(record));
                const memo = imageMemoLine(peerIdOf(record));
                const body = [memo, dg].filter(Boolean).join('；');
                const dgKey = sessionKeyOf(record);
                const dgOk = body && dgKey ? writeSessionDigest(dgKey, body) : undefined;
                if (dgOk === false) this.logger.warn('[digest] 卸载摘要写入失败（继续卸载）: key=' + dgKey);
                try { resetInjectOnce(peerIdOf(record)); } catch {  }
            } catch {  }
        }
        for (const record of records) {
            try { this.questionChannel?.cancelPending(sessionKeyOf(record)); } catch {  }
            try { this.approvalChannel?.cancelPending(sessionKeyOf(record)); } catch {  }
        }
        await Promise.allSettled(records.map((r) => r.handle.dispose()));
        this.disposing.clear();
        this.failureNoticeAt.clear();
        this.logger.info(`all sessions disposed (count=${records.length})`);
    }

    get size() {
        return this.sessions.size;
    }
}
function errorText(err) {
    return err instanceof Error ? err.message : String(err);
}
function extractMessageText(message) {
    const blocks = message?.content;
    if (!blocks || !Array.isArray(blocks))
        return '';
    const parts = [];
    for (const block of blocks) {
        if (block.type === 'text' && block.text) {
            parts.push(block.text);
        }
    }
    return parts.join('\n').trim();
}
//# sourceMappingURL=session-manager.js.map
