const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const pad = (n) => String(n).padStart(2, '0');

export function clock(t) {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '--:--';
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function sameDay(a, b) {
  const x = new Date(a);
  const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

export function relTime(t, now = Date.now()) {
  const ts = t instanceof Date ? t.getTime() : Number(t) || Date.parse(String(t));
  if (!Number.isFinite(ts)) return '时间未知';
  const diff = now - ts;
  if (diff < 0) return '刚刚';                       
  if (diff < MIN) return '刚刚';
  if (diff < 60 * MIN) return `${Math.floor(diff / MIN)}分钟前`;
  if (diff < 6 * HOUR) return `${Math.floor(diff / HOUR)}小时前`;
  const d = new Date(ts);
  if (sameDay(ts, now)) return `${clock(ts)}（${Math.floor(diff / HOUR)}小时前）`;
  const yest = new Date(now);
  yest.setDate(yest.getDate() - 1);
  if (sameDay(ts, yest.getTime())) return `昨天 ${clock(ts)}`;
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)}天前`;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function stamp(t, now = Date.now()) {
  return `[${relTime(t, now)}]`;
}

export const UNKNOWN_STAMP = '[时间未知]';
