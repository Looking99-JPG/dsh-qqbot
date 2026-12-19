import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const DEFAULT_FILE = join(homedir(), '.dsh-qqbot', 'style-exp.json');

export const DEFAULT_RULE = '〔风格实验·本群开规则〕多用「啊/呀/嘛/哦」，少用「吧/呢」（别像写通知）；一句话只说一件事，逗号串三个分句就拆成两条。';

function cfgFile() {
    return process.env.QQBOT_STYLE_EXP_FILE || DEFAULT_FILE;
}

export function styleExpConfig() {
    try {
        const p = cfgFile();
        if (!existsSync(p)) return null;
        const o = JSON.parse(readFileSync(p, 'utf8'));
        if (!o || o.enabled !== true) return null;
        if (!o.groupId || !o.startDate) return null;
        return o;
    } catch {
        return null; 
    }
}

function dayIndex(startDate, now) {
    const t = Date.parse(`${startDate}T00:00:00+08:00`);
    if (!Number.isFinite(t)) return null;
    const bj = new Date(now + 8 * 3600 * 1000);           
    const day = Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate());
    const start = new Date(t + 8 * 3600 * 1000);
    const startDay = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
    return Math.floor((day - startDay) / 86400000);
}

export function styleExpLine({ scope, peerId, now = Date.now() } = {}) {
    if (scope !== 'group') return '';
    const cfg = styleExpConfig();
    if (!cfg) return '';
    const groups = Array.isArray(cfg.groupId) ? cfg.groupId.map(String) : [String(cfg.groupId)];
    if (!groups.includes(String(peerId))) return '';
    const i = dayIndex(cfg.startDate, now);
    if (i === null || i < 0) return '';                     
    if (cfg.mode !== 'alternate' || i % 2 !== 0) return '';  
    return String(cfg.rule || DEFAULT_RULE) + '\n';
}

export function styleExpStatus({ peerId, now = Date.now() } = {}) {
    const cfg = styleExpConfig();
    if (!cfg) return { on: false, why: 'disabled' };
    const groups = Array.isArray(cfg.groupId) ? cfg.groupId.map(String) : [String(cfg.groupId)];
    if (!groups.includes(String(peerId))) return { on: false, why: 'other-group' };
    const i = dayIndex(cfg.startDate, now);
    if (i === null || i < 0) return { on: false, why: 'not-started', index: i };
    const on = cfg.mode === 'alternate' && i % 2 === 0;
    return { on, why: on ? 'on-day' : 'off-day', index: i };
}
