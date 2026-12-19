export function decideColdStartRotate({ now, today, lastDay, prevActive, quietMs, dailyEnabled, forced }) {
    const dayChanged = dailyEnabled && lastDay !== undefined && lastDay !== today;
    const quiet = quietMs > 0 && prevActive > 0 && (now - prevActive) >= quietMs;
    const rotate = Boolean(forced || dayChanged || quiet);
    const reason = forced ? 'forced' : dayChanged ? 'day-changed' : quiet ? 'quiet' : 'none';
    const idleMin = prevActive ? Math.round((now - prevActive) / 60000) : 0;
    return { rotate, reason, dayChanged, quiet, idleMin };
}
