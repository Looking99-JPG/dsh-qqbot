import { mkdirSync, appendFileSync, statSync } from 'node:fs';
import { clipSafe } from './inbound-preprocess.mjs';

export function captureForwardForensics(msg, logger, env = process.env) {
    if (String(env.QQBOT_FWD_FORENSICS ?? '1') === '0') return;
    try {
        const dir = `${env.USERPROFILE || '.'}/.dsh-qqbot`;
        mkdirSync(dir, { recursive: true });
        const file = env.QQBOT_FWD_FORENSICS_FILE || `${dir}/原始报文取证.jsonl`;
        let rawJson = '';
        try { rawJson = JSON.stringify(msg.raw ?? null); } catch { rawJson = '(不可序列化)'; }
        let elementsJson = '';
        try { elementsJson = JSON.stringify(msg.msgElements ?? null); } catch { elementsJson = '(不可序列化)'; }
        appendFileSync(file, JSON.stringify({
            t: new Date().toISOString(),
            gid: String(msg.groupOpenid ?? ''),
            senderId: String(msg.senderId ?? ''),
            msgType: msg.msgType ?? msg.messageType ?? null,
            contentLen: String(msg.content ?? '').length,
            contentHead: clipSafe(String(msg.content ?? ''), 600),
            attachmentsCount: Array.isArray(msg.attachments) ? msg.attachments.length : 0,
            msgElementsLen: elementsJson.length,
            msgElements: elementsJson.slice(0, 6000),
            rawLen: rawJson.length,
            raw: rawJson.slice(0, 12000),
        }) + '\n');
        logger?.info?.('[forward-forensics] 套娃记录已留原始报文（看 msgElements 里有没有正文即可定论）');
    } catch {  }
}

export const RAW_FORENSICS_FILE = 'D:/qqbot-data/QQ群数据/原始报文取证.jsonl';
export const RAW_FORENSICS_MAX_BYTES = 2 * 1024 * 1024;
export async function captureRawForensics({ msg, scope, peerId, env = process.env, fsOps = { appendFileSync, statSync }, nowIso = () => new Date().toISOString(), filePath = RAW_FORENSICS_FILE, maxBytes = RAW_FORENSICS_MAX_BYTES }) {
    try {
        const rawText = String(msg.content ?? '');
        if (String(env.QQBOT_RAWDUMP ?? '1') !== '0'
            && scope === 'group'
            && (rawText.length > 40 || (Array.isArray(msg.attachments) && msg.attachments.length))
            && /【表情/.test(rawText)) {
            const ap = fsOps.appendFileSync; const st = fsOps.statSync;
            const p = filePath;
            let tooBig = false;
            try { tooBig = st(p).size > maxBytes; } catch {  }
            if (!tooBig) {
                const probe = {};
                for (const k of Object.keys(msg)) {
                    if (k === 'content') continue;
                    const v = msg[k];
                    if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) probe[k] = typeof v === 'string' ? v.slice(0, 200) : v;
                    else if (Array.isArray(v)) probe[k] = v.slice(0, 3);
                }
                ap(p, JSON.stringify({ t: nowIso(), peer: String(peerId).slice(-8), who: String(msg.senderId ?? '').slice(-8), textLen: rawText.length, text: rawText.slice(0, 300), fields: probe }) + '\n', 'utf8');
            }
        }
    } catch {  }
}
