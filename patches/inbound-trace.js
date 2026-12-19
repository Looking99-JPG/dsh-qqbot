import { appendFileSync, existsSync, statSync, renameSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const MAX_BYTES = 4 * 1024 * 1024;
const CHECK_EVERY = 200;

function traceOn() {
    return String(process.env.QQBOT_INBOUND_TRACE ?? '1').trim() !== '0';
}

function traceFile() {
    const raw = String(process.env.QQBOT_INBOUND_TRACE_FILE ?? '').trim();
    if (raw) return raw;
    const home = process.env.USERPROFILE || process.env.HOME || '.';
    return join(home, '.dsh-qqbot', 'inbound-trace.jsonl');
}

const tail8 = (v) => String(v ?? '').slice(-8);

let writes = 0;

function rotateIfNeeded(f) {
    writes += 1;
    if (writes % CHECK_EVERY !== 0) return;
    try {
        if (existsSync(f) && statSync(f).size > MAX_BYTES) renameSync(f, f + '.1');
    } catch {  }
}

export function traceInbound(rec) {
    if (!traceOn()) return false;
    try {
        const f = traceFile();
        try { mkdirSync(dirname(f), { recursive: true }); } catch {  }
        const row = {
            t: new Date().toISOString(),
            ev: String(rec?.ev ?? '?'),
            scope: rec?.scope === 'c2c' ? 'c2c' : 'group',
            gid: tail8(rec?.gid),
            who: tail8(rec?.who),
            m: rec?.m === true,
            n: Number.isFinite(Number(rec?.n)) ? Number(rec.n) : 0,
        };
        if (rec?.why) row.why = String(rec.why);
        if (rec?.rule) row.rule = String(rec.rule);
        if (rec?.hasImage === true) row.hasImage = true;
        if (Number.isFinite(Number(rec?.burst))) row.burst = Number(rec.burst);
        rotateIfNeeded(f);
        appendFileSync(f, JSON.stringify(row) + '\n', 'utf8');
        return true;
    } catch {
        return false;
    }
}

export function _reset() {
    writes = 0;
}

export function _state() {
    return { on: traceOn(), file: traceFile(), writes };
}
