import { appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const CLAIM_RE = new RegExp([
    '\\d{1,2}:\\d{2}',                       
    '\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}',      
    '\\d{1,2}\\s*月\\s*\\d{1,2}\\s*[日号]',    
    '\\d{1,2}\\s*[日号](?=\\s*(?:前|后|开始|到期|结束|截止|发|上线|撤))', 
    '\\d+(?:\\.\\d+)?\\s*%',                  
    '\\d+\\.\\d+',                            
    '\\d+(?:\\.\\d+)?\\s*(?:p|P|元|块|万|亿|w|W)', 
    '\\d{3,}',                                
].join('|'), 'g');

function norm(s) {
    return String(s ?? '')
        .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
        .replace(/(?<=\d)[,，](?=\d{3}\b)/g, '')
        .replace(/\s+/g, '');
}

export function claimTokens(text) {
    const t = String(text ?? '');
    const out = [];
    for (const m of t.matchAll(CLAIM_RE)) {
        const raw = String(m[0] ?? '').trim();
        if (!raw) continue;
        if (/^[0-9a-fA-F]{8,}$/.test(raw) && !/[.:/%月日号pP元块万亿]/.test(raw)) continue;
        out.push(raw);
    }
    return [...new Set(out)];
}

export function ungroundedClaims({ text, injected } = {}) {
    const toks = claimTokens(text);
    if (!toks.length) return [];
    const ground = norm(injected);
    return toks.filter((tok) => {
        const n = norm(tok);
        if (!n) return false;
        return !ground.includes(n);
    });
}

export function numMarkEnabled() {
    return String(process.env.QQBOT_NUM_MARK ?? '1') !== '0';
}

function ledgerPath() {
    return process.env.QQBOT_NUM_MARK_FILE || join(homedir(), '.dsh-qqbot', 'numbers-without-tools.jsonl');
}

export function noteNumMark({ peer, scope, toolCount, tokens, text, injectedLen, tag, logger } = {}) {
    try {
        if (!numMarkEnabled()) return false;
        if (Number(toolCount ?? 0) > 0) return false;           
        if (!Array.isArray(tokens) || !tokens.length) return false;
        const row = {
            t: new Date().toISOString(),
            peer: String(peer ?? ''),
            scope: String(scope ?? ''),
            tag: String(tag ?? ''),
            tools: Number(toolCount ?? 0),
            tokens: tokens.slice(0, 8),
            injectedLen: Number(injectedLen ?? 0),
            head: String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
        };
        appendFileSync(ledgerPath(), JSON.stringify(row) + '\n', 'utf8');
        try { logger?.info?.(`[num-mark] 无工具报数 tag=${row.tag} tokens=${row.tokens.join(',')}`); } catch {  }
        return true;
    } catch { return false; }
}
