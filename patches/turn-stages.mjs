import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MAX_BYTES = 4 * 1024 * 1024;

export const FILE = () =>
    process.env.QQBOT_TURN_STAGES_FILE
    || process.env.QQBOT_INBOUND_TRACE_FILE
    || path.join(os.homedir(), '.dsh-qqbot', 'inbound-trace.jsonl');

export const ENABLED = () => !/^(0|off|false|no)$/i.test(String(process.env.QQBOT_TURN_STAGES ?? 'on').trim());

function rotateIfBig(file) {
    try {
        if (statSync(file).size > MAX_BYTES) renameSync(file, `${file}.old`);
    } catch {  }
}

function write(obj) {
    if (!ENABLED()) return;
    const file = FILE();
    try {
        mkdirSync(path.dirname(file), { recursive: true });
        if (process.env.QQBOT_TURN_STAGES_FILE) rotateIfBig(file);
        appendFileSync(file, JSON.stringify({ ...obj, kind: 'stage' }) + '\n', 'utf8');
    } catch {  }
}

let seq = 0;
const nextId = () => `${Date.now().toString(36)}-${(seq = (seq + 1) % 100000).toString(36)}`;

export async function stage(name, fn, meta = {}) {
    const id = nextId();
    const t0 = Date.now();
    write({ t: new Date(t0).toISOString(), id, stage: name, ev: 'start', ...meta });
    try {
        const out = await fn();
        write({ t: new Date().toISOString(), id, stage: name, ev: 'end', ms: Date.now() - t0, ...meta });
        return out;
    } catch (e) {
        write({
            t: new Date().toISOString(), id, stage: name, ev: 'error', ms: Date.now() - t0,
            err: String(e && e.message ? e.message : e).slice(0, 200),
            stack: String((e && e.stack) || '').split(/\r?\n/).slice(1, 4).map((s) => s.trim()).join(' | ').slice(0, 400),
            ...meta,
        });
        throw e;
    }
}

export function mark(name, meta = {}) {
    write({ t: new Date().toISOString(), stage: name, ev: 'mark', ...meta });
}
