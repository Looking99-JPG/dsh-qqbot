export const SCORE_DEFAULTS = Object.freeze({
  base: 0.55,
  missBonusStep: 0.05,
  missBonusCap: 0.25,
  coldHours: 6,
  coldFactor: 1.5,
  peakBusyMsgs: 8,
  dryRun: true,
});

export function hourFactor(hour) {
  const h = Number(hour);
  if (!Number.isFinite(h)) return 1;
  if (h >= 19 && h < 23) return 0.85;
  if (h >= 12 && h < 14) return 0.9;
  if (h >= 10 && h < 18) return 1.0;
  if (h >= 23 || h < 7) return 1.6;
  return 1.1;
}

export function peakFactor(o) {
  const cfg = o || {};
  const n = Number(cfg.recentMsgs) || 0;
  const busy = Number(cfg.peakBusyMsgs ?? SCORE_DEFAULTS.peakBusyMsgs);
  if (n >= busy * 2) return 0.8;
  if (n >= busy) return 0.9;
  if (n === 0) return 1.25;
  return 1.0;
}

export function scoreProactive(o) {
  const d = SCORE_DEFAULTS;
  const cfg = o || {};
  const rand = typeof cfg.rand === 'function' ? cfg.rand : Math.random;
  const hour = Number(cfg.hour ?? new Date(Number(cfg.now ?? Date.now())).getHours());
  const hf = hourFactor(hour);
  const pf = peakFactor(cfg);
  const miss = Math.min(d.missBonusCap, (Number(cfg.misses) || 0) * d.missBonusStep);
  const hoursSince = cfg.hoursSinceLastSpoke == null ? NaN : Number(cfg.hoursSinceLastSpoke);
  const cold = hoursSince > d.coldHours ? d.coldFactor : 1;
  const raw = (d.base * hf * pf) - miss;
  const line = Math.max(0.05, Math.min(0.95, raw / cold));
  const roll = rand();
  const decision = roll >= line ? 'say' : 'skip';
  return {
    roll: Number(roll.toFixed(3)),
    line: Number(line.toFixed(3)),
    decision,
    factors: { hourFactor: hf, peakFactor: pf, missBonus: Number(miss.toFixed(2)), coldDiv: cold, hoursSinceLastSpoke: Number.isFinite(hoursSince) ? hoursSince : null },
    why: 'line=' + d.base + '×' + hf + '×' + pf + (miss ? '−' + miss.toFixed(2) : '') + (cold > 1 ? '÷' + cold : '') + '=' + line.toFixed(3) + ' roll=' + roll.toFixed(3) + ' ⇒ ' + decision,
  };
}
