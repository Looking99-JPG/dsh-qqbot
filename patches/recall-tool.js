import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { getBot, findOwn, findFrom } from './recall-ring.js';

export const RECALL_TOOL_NAME = 'qqbot_recall';

const MAX_AGE_MS = 115 * 1000;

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

const clip = (s, n = 80) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);

export function registerRecallTool(ctx, logger, env = {}) {
    if (['0', 'off', 'false', 'no'].includes(String(process.env.QQBOT_RECALL_TOOL ?? '').trim().toLowerCase())) {
        logger.info('im-qqbot: qqbot_recall 未注册（QQBOT_RECALL_TOOL 关）');
        return;
    }
    const tools = ctx.get('tools');
    if (!tools?.register) {
        logger.warn('im-qqbot: tools 服务不可用，qqbot_recall 工具未注册');
        return;
    }
    const manager = env?.manager;
    tools.register({
        name: RECALL_TOOL_NAME,
        description:
            'Recall (delete) one message in the CURRENT conversation. '
            + "kind='self' (default) recalls the last message I just sent here — use it when I said something wrong, duplicated, or want to take my words back. "
            + "kind='sender' recalls that sender's latest message (pass their openid, as shown in group history as `[名字 (openid)]`) — only works if I am an admin of this group; otherwise the platform refuses. "
            + 'Platform hard limit: only messages sent within the last 2 minutes can be recalled, and a recall cannot be undone. '
            + 'You never pass raw msgIds — the server resolves the target in this conversation only.',
        parameters: {
            type: 'object',
            properties: {
                kind: {
                    type: 'string',
                    enum: ['self', 'sender'],
                    description: "self = recall my own last message here (default); sender = recall that person's latest message here.",
                },
                sender: {
                    type: 'string',
                    description: "Required when kind='sender': the sender's openid (or its tail). Full openids appear in group history lines as `[名字 (openid)]`.",
                },
            },
            required: [],
            additionalProperties: false,
        },
        output: {
            schema: {
                type: 'object',
                properties: {
                    kind: { type: 'string' },
                    msgId: { type: 'string' },
                    preview: { type: 'string' },
                    ageSeconds: { type: 'integer' },
                },
                required: ['kind', 'msgId', 'preview', 'ageSeconds'],
                additionalProperties: false,
            },
            render: (_args, value) => {
                const v = value;
                return [{ type: 'text', text: `已撤回（${v.kind}，${v.ageSeconds}s 前）：「${v.preview}」` }];
            },
        },
        async execute(args, exec) {
            const kind = args?.kind === 'sender' ? 'sender' : 'self';
            const rt = exec?.agent !== undefined ? manager?.findByAgent?.(exec.agent)?.replyTarget : undefined;
            if (!rt?.scope || !(rt.targetId ?? rt.groupId)) {
                throw new Error('qqbot_recall: 拿不到当前会话（只能撤当前会话里的消息）');
            }
            const scope = rt.scope;
            const targetId = String(rt.targetId ?? rt.groupId);
            const bot = getBot() ?? env?.bot;
            if (typeof bot?.recallMessage !== 'function') {
                throw new Error('qqbot_recall: 撤回接口不可用（bot 实例还没就绪，等下一轮再试）');
            }
            if (kind === 'sender' && scope !== 'group') {
                throw new Error('qqbot_recall: 私聊里只能撤我自己发的话；撤别人那句只在群里有权限');
            }
            let rec = null;
            if (kind === 'self') {
                rec = findOwn(scope, targetId);
                if (!rec) throw new Error('qqbot_recall: 这个会话里还没有「我刚发出去的话」可撤（或已超过 5 分钟被清）');
            } else {
                const sender = String(args?.sender ?? '').trim();
                if (!sender) throw new Error("qqbot_recall: kind='sender' 必须给 sender（对方 openid，聊天行里的那串）");
                rec = findFrom(scope, targetId, sender);
                if (!rec) throw new Error(`qqbot_recall: 这个会话里找不到「${clip(sender, 20)}」最近发的消息（或已超过 5 分钟被清）`);
            }
            const rawAgeMs = Date.now() - Number(rec.t ?? 0);
            const ageMs = Number.isFinite(rawAgeMs) && rawAgeMs > 0 ? rawAgeMs : 0;
            if (!Number.isFinite(rawAgeMs) || rawAgeMs > MAX_AGE_MS) {
                writeLog({ t: new Date().toISOString(), skill: 'tool', kind, senderId: rec.senderId ?? '', msgId: rec.msgId, text: clip(rec.text), why: 'too-old', count: 0, ok: false, line: '' });
                throw new Error(`qqbot_recall: 那条已经是 ${Math.round(ageMs / 1000)} 秒前了，平台只认 2 分钟内（超了必失败），换条近的或直接说话`);
            }
            let ok = false;
            let errMsg = '';
            try {
                await bot.recallMessage({ scope, targetId }, rec.msgId);
                ok = true;
            } catch (e) {
                errMsg = String(e?.message ?? e).slice(0, 200);
                writeLog({ t: new Date().toISOString(), skill: 'tool', kind, senderId: rec.senderId ?? '', msgId: rec.msgId, text: clip(rec.text), why: /40062003|无操作权限|权限/.test(errMsg) ? 'no-permission' : 'recall-failed', count: 0, ok: false, line: '', err: errMsg });
            }
            if (!ok) {
                throw new Error(`qqbot_recall: 撤回失败（平台原因：${errMsg || '未知'}）`
                    + (/40062003|无操作权限|权限/.test(errMsg) ? ' —— 这个群我不是管理员，只能撤我自己发的话' : ''));
            }
            writeLog({ t: new Date().toISOString(), skill: 'tool', kind, senderId: rec.senderId ?? '', msgId: rec.msgId, text: clip(rec.text), why: `tool-${kind}`, count: 0, ok: true, line: '' });
            logger.info(`im-qqbot: qqbot_recall 撤回 ${kind} msgId=${rec.msgId}（${Math.round(ageMs / 1000)}s 前）`);
            return { kind, msgId: rec.msgId, preview: clip(rec.text, 40), ageSeconds: Math.round(ageMs / 1000) };
        },
    });
    logger.info('im-qqbot: qqbot_recall 工具已注册');
}
