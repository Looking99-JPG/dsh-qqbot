const PAD = (n) => String(n).padStart(2, '0');
const WEEK = '日一二三四五六';

export function clockParts(now = new Date()) {
    const ms = now instanceof Date ? now.getTime() : Number(now);
    if (!Number.isFinite(ms)) return null;             
    const bj = new Date(ms + 8 * 3600_000);
    if (Number.isNaN(bj.getTime())) return null;
    const iso = bj.toISOString();
    return {
        date: iso.slice(0, 10),
        hhmm: iso.slice(11, 16),
        hhmmss: iso.slice(11, 19),
        weekday: `周${WEEK[bj.getUTCDay()]}`,
    };
}

export function clockInjectEnabled() {
    return String(process.env.QQBOT_CLOCK_INJECT ?? '1') !== '0';
}

export function clockLine(now = new Date(), { enabled } = {}) {
    if (enabled === false || (enabled === undefined && !clockInjectEnabled())) return '';
    const p = clockParts(now);
    if (!p) return '';
    return `〔今天〕${p.date} ${p.hhmm} ${p.weekday}`;
}

export function clockInline(now = new Date(), { enabled } = {}) {
    if (enabled === false || (enabled === undefined && !clockInjectEnabled())) return '';
    const p = clockParts(now);
    if (!p) return '';
    return `${p.date} ${p.hhmm} ${p.weekday}`;
}

export function clockFull(now = new Date()) {
    const p = clockParts(now);
    if (!p) return '';
    return `${p.date} ${p.hhmmss} ${p.weekday}`;
}
