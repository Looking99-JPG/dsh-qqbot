import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';

export const PROMPT_HEAD_CHARS = 600;
export const DEFAULT_INJECTION_LOG = 'D:/qqbot-data/QQ群数据/injection-log.jsonl';

export function promptLogEnabled() {
    return String(process.env.QQBOT_PROMPT_LOG ?? '1') !== '0';
}

export function promptLogLine({ text, scope, peerId, now = new Date() } = {}) {
    if (!promptLogEnabled()) return null;
    const s = String(text ?? '');
    const t = (now instanceof Date ? now : new Date(now)).toISOString();
    const anchorAt = s.indexOf('〔谁〕');
    return {
        t,
        type: 'prompt',
        scope,
        peerId,
        len: s.length,
        head: s.slice(0, PROMPT_HEAD_CHARS),
        sha: createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 12),
        hasAnchor: anchorAt >= 0,
        anchorAt,
    };
}

export function appendPromptLog({ file, ...args } = {}) {
    const line = promptLogLine(args);
    if (!line) return null;
    try {
        appendFileSync(file || process.env.QQBOT_INJECTION_LOG || DEFAULT_INJECTION_LOG, JSON.stringify(line) + '\n');
    } catch {  }
    return line;
}
