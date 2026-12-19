import { existsSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { isPathAllowed, resolveAgentCwd, sendMediaFile } from "./send-media.js";

async function isProactiveRecordSafe(rec) {
    try { const m = await import('../transport/inbound-session-record.mjs'); return m.isProactiveRecord(rec); } catch { return rec?.__proactive === true; }
}

export const SEND_FILE_TOOL_NAME = 'qqbot_send_file';
const DESCRIPTION = 'Send a local file (image, video, voice, or generic file) to the QQ user or group '
    + 'of the CURRENT conversation only. Pass the absolute path of a file that already exists on disk and lies in an allowed directory (media dir / agent cwd). '
    + 'An explicit target MUST equal the current conversation (cross-conversation sends are refused); proactive/scheduled turns cannot send media (only a real-user turn can). '
    + 'Use this when the user asks you to deliver a generated file (chart, report, exported data, '
    + 'screenshot, etc.) or to send an existing media/file back to them.';
function parseTarget(input) {
    const idx = input.indexOf(':');
    if (idx <= 0)
        return undefined;
    const scope = input.slice(0, idx);
    const targetId = input.slice(idx + 1);
    if (!targetId || (scope !== 'c2c' && scope !== 'group'))
        return undefined;
    return { scope, targetId };
}
function currentTarget(agent, manager, targets) {
    const agentId = agent?.id;
    if (targets !== undefined && typeof agentId === 'string' && agentId !== '') {
        return targets.targetFor(agentId);
    }
    return manager.findByAgent(agent)?.replyTarget;
}
function effectiveTarget(agent, manager, targets) {
    if (agent === undefined || agent === null) return undefined;
    try {
        const tracked = currentTarget(agent, manager, targets);
        if (tracked !== undefined) return tracked;
    } catch {  }
    try { return manager.findByAgent(agent)?.replyTarget; } catch { return undefined; }
}
export function registerSendFileTool(ctx, bot, manager, config, logger, targets) {
    const tools = ctx.get('tools');
    if (!tools?.register) {
        logger.warn('im-qqbot: tools 服务不可用，qqbot_send_file 工具未注册');
        return;
    }
    const cwd = resolveAgentCwd(config.cwd);
    const definition = {
        name: SEND_FILE_TOOL_NAME,
        description: DESCRIPTION,
        parameters: {
            type: 'object',
            properties: {
                file_path: {
                    type: 'string',
                    description: 'Absolute path to the local file to send (image/video/voice/generic file).',
                },
                target: {
                    type: 'string',
                    description: 'Optional send target as "c2c:openid" or "group:openid". Omit to send to the current conversation. If given it MUST equal the current conversation — any other target is refused (no cross-conversation sends).',
                },
            },
            required: ['file_path'],
            additionalProperties: false,
        },
        output: {
            schema: {
                type: 'object',
                properties: {
                    fileName: { type: 'string' },
                    fileSize: { type: 'integer' },
                    target: { type: 'string' },
                    fileUuid: { type: 'string' },
                    messageId: { type: 'string' },
                },
                required: ['fileName', 'fileSize', 'target', 'fileUuid'],
                additionalProperties: false,
            },
            render: (_args, value) => {
                const v = value;
                return [{ type: 'text', text: `已发送 ${v.fileName} → ${v.target}` }];
            },
        },
        async execute(args, exec) {
            let trackedTarget;
            try { trackedTarget = targets?.targetFor?.(exec?.agent?.id); } catch { trackedTarget = undefined; }
            if (trackedTarget?.forceProactive === true || (await isProactiveRecordSafe(manager?.findByAgent?.(exec?.agent)))) {
                throw new Error('qqbot_send_file: 主动发言轮不发媒体（只由真人要求触发）');
            }
            const { file_path, target } = args;
            if (typeof file_path !== 'string' || file_path.length === 0) {
                throw new Error('qqbot_send_file: `file_path` must be a non-empty string');
            }
            let replyTarget;
            const current = effectiveTarget(exec?.agent, manager, targets);
            if (target !== undefined && target !== '') {
                const parsed = parseTarget(target);
                if (parsed === undefined) {
                    throw new Error(`qqbot_send_file: target 格式错误，需要 c2c:openid 或 group:openid，收到: ${target}`);
                }
                if (current === undefined) {
                    throw new Error('qqbot_send_file: 只允许发回当前会话（当前会话目标不可解析，拒绝按显式 target 发送）');
                }
                if (parsed.scope !== current.scope || String(parsed.targetId) !== String(current.targetId)) {
                    throw new Error('qqbot_send_file: 只允许发回当前会话（显式 target 与当前会话不一致）');
                }
                replyTarget = current;
            }
            else if (exec?.agent !== undefined) {
                replyTarget = current;
            }
            if (replyTarget === undefined) {
                throw new Error('qqbot_send_file: 无法确定当前会话的发送目标（不会改用显式 target 兜底）');
            }
            const absPath = resolve(file_path);
            if (!isPathAllowed(absPath, config.sendFile, cwd)) {
                throw new Error(`qqbot_send_file: file_path 不在允许的目录内: ${absPath}`);
            }
            if (!existsSync(absPath)) {
                throw new Error(`qqbot_send_file: 文件不存在: ${absPath}`);
            }
            const fileName = basename(absPath);
            const result = await sendMediaFile(bot, replyTarget, absPath);
            if (result.outcome === 'missing') {
                throw new Error(`qqbot_send_file: 文件不存在或不可读: ${absPath}`);
            }
            if (result.outcome === 'failed') {
                throw new Error(`qqbot_send_file: 发送失败: ${result.error}`);
            }
            logger.info(`im-qqbot: qqbot_send_file 发送 ${fileName} (${result.size} bytes) → ${replyTarget.scope}:${replyTarget.targetId}`);
            return {
                fileName,
                fileSize: result.size,
                target: `${replyTarget.scope}:${replyTarget.targetId}`,
                fileUuid: result.fileUuid ?? '',
                ...(result.messageId !== undefined ? { messageId: result.messageId } : {}),
            };
        },
    };
    tools.register(definition);
    logger.info('im-qqbot: qqbot_send_file 工具已注册');
}
//# sourceMappingURL=send-file-tool.js.map
