import { randomUUID } from 'node:crypto';
import { decodeButtonData } from "./button-utils.js";
import { appendFileSync } from "node:fs";
const APPROVAL_LOG = process.env.QQBOT_APPROVAL_LOG || "D:/qqbot-data/QQ群数据/审批通道日志.jsonl";
function auditApproval(outcome, key, scope) {
    try {
        appendFileSync(APPROVAL_LOG, JSON.stringify({ t: new Date().toISOString(), outcome, key: String(key || ""), scope: String(scope || "") }) + "\n");
    } catch {  }
}
import { buildApprovalKeyboard, buildApprovalText } from "./approval-renderer.js";
const COMMAND_CLIP = 500;
function commandOf(req) {
    if (req.callId === undefined)
        return undefined;
    const events = req.agent.session?.snapshotEvents?.();
    if (!Array.isArray(events))
        return undefined;
    for (let i = events.length - 1; i >= 0; i -= 1) {
        const event = events[i];
        if (!event || event.type !== 'tool/call')
            continue;
        const data = event.data;
        if (String(data?.callId) !== String(req.callId))
            continue;
        const raw = data?.arguments;
        if (typeof raw !== 'string')
            return undefined;
        try {
            const parsed = JSON.parse(raw);
            if (parsed !== null && typeof parsed === 'object' && 'command' in parsed) {
                const command = parsed.command;
                if (typeof command === 'string')
                    return command;
            }
        }
        catch {
        }
        return raw.length <= COMMAND_CLIP ? raw : `${raw.slice(0, COMMAND_CLIP)}…`;
    }
    return undefined;
}
function envOwner() {
    const raw = String(process.env.QQBOT_OWNER_OPENID || '').trim();
    return /^[0-9A-Za-z_-]{6,64}$/.test(raw) ? raw : '';
}
export class ApprovalChannel {
    pending = new Map();
    manager;
    sender;
    logger;
    ownerId = '';
    ownerTried = false;
    config;
    targets;
    constructor(manager, sender, config, logger, targets) {
        this.manager = manager;
        this.sender = sender;
        this.config = config;
        this.logger = logger;
        this.targets = targets;
    }
    async resolveOwner() {
        if (this.ownerTried)
            return this.ownerId;
        this.ownerTried = true;
        const env = envOwner();
        if (env) {
            this.ownerId = env;
            return this.ownerId;
        }
        try {
            const mod = await import('./proactive.js');
            const id = String(typeof mod.masterOpenid === 'function' ? mod.masterOpenid() : '').trim();
            if (/^[0-9A-Za-z_-]{6,64}$/.test(id))
                this.ownerId = id;
        }
        catch {  }
        if (!this.ownerId)
            this.logger?.warn?.('im-qqbot: approval channel 没有主人 openid（QQBOT_OWNER_OPENID / 成员.json）⇒ 审批一律不发（fail-closed）');
        return this.ownerId;
    }
    install(ctx) {
        const self = this;
        ctx.on('approval/request', (req, next) => {
            const request = req;
            const nextFn = next;
            const record = self.manager.findBySessionId(request.agent.id);
            const target = record ? self.resolveTarget(request.agent.id, record) : undefined;
            if (record && target)
                return self.park(record, target, request);
            return nextFn();
        }, { global: true, prepend: true });
        this.logger.info('im-qqbot: QQ approval channel installed');
    }
    cancelPending(sessionKey) {
        const entry = this.pending.get(sessionKey);
        if (!entry)
            return;
        this.pending.delete(sessionKey);
        this.removeAbort(entry);
        entry.resolve('cancelled');
    }
    handleInteraction(event) {
        const peerId = event.group_openid ?? event.user_openid;
        if (!peerId)
            return false;
        const scope = event.group_openid ? 'group' : 'c2c';
        const record = this.manager.getSessionRecord(scope, peerId);
        if (!record)
            return false;
        const entry = this.pending.get(record.sessionKey);
        if (!entry)
            return false;
        const data = event.data?.resolved?.button_data;
        if (!data)
            return false;
        const button = decodeButtonData(data);
        if (!button || button.t !== 'approval')
            return false;
        if (button.n !== entry.nonce) {
            this.logger.warn(`im-qqbot: approval button nonce mismatch: key=${record.sessionKey}`);
            return false;
        }
        const clicker = event.group_member_openid ?? event.user_openid;
        if (this.config.access.c2cMode === 'allowlist'
            && (!clicker || !this.config.access.c2cAllow.includes(clicker))) {
            this.logger.warn(`im-qqbot: approval button rejected (clicker not allowlisted): user=${clicker ?? '(missing)'} key=${record.sessionKey}`);
            return false;
        }
        const ownerClicker = String(event.user_openid ?? '').trim();
        const owner = this.ownerId || envOwner();
        if (!owner || ownerClicker !== owner) {
            this.logger?.warn?.(`im-qqbot: approval click ignored (not owner) key=${record.sessionKey} who=${ownerClicker ? `${ownerClicker.slice(0, 8)}…` : '(none)'}`);
            return false;
        }
        this.pending.delete(record.sessionKey);
        this.removeAbort(entry);
        entry.resolve(button.d === 'allow' ? 'allowed-once' : 'rejected');
        return true;
    }
    async park(record, target, request) {
        const key = record.sessionKey;
        if (record.scope === 'group') {
            this.logger?.warn?.(`im-qqbot: approval suppressed in group key=${key}（群内不发审批）`);
            auditApproval('suppressed-group', key, record.scope);
            return 'unavailable';
        }
        const owner = await this.resolveOwner();
        if (!owner || String(record.peerId ?? '') !== owner) {
            this.logger?.warn?.(`im-qqbot: approval suppressed (not owner c2c) key=${key}`);
            auditApproval('suppressed-not-owner', key, record.scope);
            return 'unavailable';
        }
        if (request.signal?.aborted)
            return 'cancelled';
        const command = commandOf(request);
        const nonce = randomUUID().slice(0, 8);
        try {
            await this.sender.sendMarkdown(target, buildApprovalText(request, command), { keyboard: buildApprovalKeyboard(nonce) });
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.logger.error(`im-qqbot: approval send failed key=${key}: ${msg}`);
            auditApproval('send-failed', key, record.scope);
            return 'unavailable'; 
        }
        return new Promise((resolve) => {
            const entry = { record, request, resolve, nonce };
            if (request.signal) {
                const onAbort = () => {
                    if (this.pending.get(key) !== entry)
                        return;
                    this.pending.delete(key);
                    resolve('cancelled');
                };
                entry.onAbort = onAbort;
                request.signal.addEventListener('abort', onAbort, { once: true });
            }
            this.pending.set(key, entry);
            this.logger.info(`im-qqbot: approval sent to QQ, waiting for decision key=${key}`);
            auditApproval('sent', key, record.scope);
        });
    }
    resolveTarget(sessionId, record) {
        return this.targets ? this.targets.targetFor(sessionId) : record.replyTarget;
    }
    removeAbort(entry) {
        if (entry.onAbort && entry.request.signal) {
            entry.request.signal.removeEventListener('abort', entry.onAbort);
        }
    }
}
