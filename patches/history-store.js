import { MemoryHistoryStore } from '@tencent-connect/qqbot-nodejs';
import { bumpVolume, clearVolumeOf, budgetTail } from './history-adapt.js';

const DEFAULT_TTL_MS = 10 * 60 * 1000;

function ttlMs() {
    const v = Number(process.env.QQBOT_HISTORY_TTL_MS);
    return Number.isFinite(v) && v >= 0 ? v : DEFAULT_TTL_MS;
}

const consumedAt = new Map();

function volumeWindowMs() {
    const ttl = ttlMs();
    return ttl > 0 ? ttl : DEFAULT_TTL_MS;
}

class TtlHistoryStore extends MemoryHistoryStore {
    append(groupKey, entry, limit) {
        try { bumpVolume(groupKey, Date.now(), volumeWindowMs()); } catch {  }
        return super.append(groupKey, entry, limit);
    }
    list(groupKey, limit) {
        const now = Date.now();
        const ttl = ttlMs();
        const ttlFloor = ttl === 0 ? now : now - ttl;
        const floor = Math.max(ttlFloor, consumedAt.get(groupKey) ?? 0);
        const all = super.list(groupKey, 100000) ?? [];
        const recent = all.filter((e) => Number(e?.timestamp ?? 0) > floor);
        const byCount = recent.slice(-Math.max(1, limit));
        const budget = Number(process.env.QQBOT_HISTORY_CHAR_BUDGET ?? 2000);
        return budgetTail(byCount, budget).kept;
    }
    clear(groupKey) {
        consumedAt.delete(groupKey);
        clearVolumeOf(groupKey);   
        super.clear(groupKey);
    }
}

let _store = null;

export function getHistoryStore() {
    if (!_store)
        _store = new TtlHistoryStore();
    return _store;
}

export function historyGroupKey(appId, groupId) {
    return `${appId}:${groupId}`;
}

export function markGroupHistoryConsumed(appId, groupId, at = Date.now()) {
    const key = historyGroupKey(appId, groupId);
    const prev = consumedAt.get(key) ?? 0;
    consumedAt.set(key, Math.max(prev, at));
}

export function clearGroupHistory(appId, groupId) {
    const key = historyGroupKey(appId, groupId);
    consumedAt.delete(key);
    clearVolumeOf(key);
    _store?.clear?.(key);
}
