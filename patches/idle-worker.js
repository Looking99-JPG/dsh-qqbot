import { readFileSync, writeFileSync, existsSync, appendFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = join(homedir(), '.dsh-qqbot');
const LOCK = join(DIR, 'idle.lock');
const STATE = join(DIR, 'idle-state.json');
const LOG = join(DIR, 'idle-log.jsonl');
const GROUP_INFO = join(DIR, 'group-info.json');
const LOCK_MS = 55 * 60 * 1000;
const PROFILE_EVERY_MS = 24 * 60 * 60 * 1000;
const HERE = dirname(fileURLToPath(import.meta.url));

const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return d; } };
const writeJson = (p, v) => { try { writeFileSync(p, JSON.stringify(v, null, 2), 'utf8'); return true; } catch { return false; } };
const log = (obj) => { try { appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), ...obj }) + '\n', 'utf8'); } catch { } };

export const DEFAULT_IDLE_GROUP_IDS = Object.freeze([
    'FAKE0000000000000000000000000004',   
    'FAKE0000000000000000000000000001',   
    'FAKE0000000000000000000000000003',   
]);
const GROUP_SYNC_DIR_ENV = 'QQBOT_GROUP_SYNC_DIR';
const GROUP_SYNC_DIR_DEFAULT = 'D:/qqbot-data/runtime/qqbot-groupinfo-20261215/sync';
function syncSourcePath(env, fileKey, fileName) {
    const e = env || {};
    const explicit = e[fileKey] || process.env[fileKey];
    if (explicit) return explicit;
    const dir = e[GROUP_SYNC_DIR_ENV] || process.env[GROUP_SYNC_DIR_ENV] || GROUP_SYNC_DIR_DEFAULT;
    return join(dir, fileName);
}

export function knownGroupIds(env = process.env) {
    const raw = String(env?.QQBOT_GROUPS || '').trim();
    if (raw) return raw.split(/[,，\s]+/).filter(Boolean);
    const ids = [];
    const seen = new Set();
    const add = (g) => {
        const s = String(g ?? '').trim();
        if (!s || seen.has(s)) return;
        seen.add(s);
        ids.push(s);
    };
    for (const id of DEFAULT_IDLE_GROUP_IDS) add(id);
    const state = readJson(syncSourcePath(env, 'QQBOT_GROUP_STATE_FILE', 'group-state.json'), null);
    const map = readJson(syncSourcePath(env, 'QQBOT_GROUP_QQ_MAP_FILE', 'group-qq-map.json'), null);
    const syncInfo = readJson(syncSourcePath(env, 'QQBOT_GROUP_INFO_SYNC_FILE', 'group-info-sync.json'), null);
    const failed = new Set();
    if (state && typeof state === 'object' && !Array.isArray(state)) {
        for (const [gid, v] of Object.entries(state)) {
            if (v && typeof v === 'object' && v.status === 'failed') failed.add(gid);
        }
    }
    const addAuthoritative = (gid) => {
        const s = String(gid ?? '').trim();
        if (!s || failed.has(s)) return;
        add(s);
    };
    if (map && typeof map === 'object' && !Array.isArray(map)) {
        if (map.map && typeof map.map === 'object' && !Array.isArray(map.map)) for (const gid of Object.keys(map.map)) addAuthoritative(gid);
        if (map.qqToGid && typeof map.qqToGid === 'object' && !Array.isArray(map.qqToGid)) for (const gid of Object.values(map.qqToGid)) addAuthoritative(gid);
    }
    if (state && typeof state === 'object' && !Array.isArray(state)) {
        for (const gid of Object.keys(state)) addAuthoritative(gid);
    }
    if (syncInfo && typeof syncInfo === 'object' && Array.isArray(syncInfo.groups)) {
        for (const g of syncInfo.groups) {
            if (g && typeof g.groupId === 'string' && g.status !== 'failed') addAuthoritative(g.groupId);
        }
    }
    return ids;
}

function groupIds() { return knownGroupIds(process.env); }

function creds() {
    if (process.env.QQBOT_APPID && process.env.QQBOT_APPSECRET) {
        return { appId: process.env.QQBOT_APPID, secret: process.env.QQBOT_APPSECRET };
    }
    const p = process.env.QQBOT_CORDIS_PATCH || join(homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
    try {
        const t = readFileSync(p, 'utf8');
        const appId = /appId:\s*'([^']+)'/.exec(t)?.[1];
        const secret = /appSecret:\s*'([^']+)'/.exec(t)?.[1];
        if (appId && secret) return { appId, secret };
    } catch { }
    return null;
}

async function getToken(c) {
    const r = await fetch('https://bots.qq.com/app/getAppAccessToken', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appId: c.appId, clientSecret: c.secret }),
    });
    const j = await r.json();
    return j.access_token || '';
}

export async function syncGroupInfo(opts = {}) {
    const {
        env = process.env,
        file = GROUP_INFO,
        readJsonFn = readJson,
        writeJsonFn = writeJson,
        credsFn = creds,
        getTokenFn = getToken,
        fetchFn = globalThis.fetch,
        now = () => new Date(),
    } = opts;
    const c = credsFn();
    if (!c) return { ok: false, why: 'no-creds' };
    const token = await getTokenFn(c);
    if (!token) return { ok: false, why: 'no-token' };
    const ids = knownGroupIds(env);
    const out = readJsonFn(file, {}) || {};
    let n = 0;
    let failed = 0;
    for (const gid of ids) {
        try {
            const r = await fetchFn('https://api.sgroup.qq.com/v2/groups/' + gid + '/info', {
                headers: { Authorization: 'QQBot ' + token, 'X-Union-Appid': c.appId },
            });
            if (!r || !r.ok) { failed++; continue; }
            const j = await r.json();
            out[gid] = {
                name: j.group_name ?? '', members: j.group_member_num ?? null,
                tags: j.group_tags ?? [], memo: j.group_finger_memo ?? '',
                at: now().toISOString(),
            };
            n++;
        } catch { failed++;  }
    }
    if (n) writeJsonFn(file, out);
    return { ok: n > 0, groups: n, attempted: ids.length, failed };
}

function refreshProfiles(state) {
    const last = Number(state.lastProfileAt || 0);
    if (Date.now() - last < PROFILE_EVERY_MS) return { ok: true, skipped: 'recent' };
    const script = join(HERE, 'profile-refresh.mjs');
    if (!existsSync(script)) return { ok: false, why: 'no-script' };
    try {
        const child = spawn(process.execPath, [script, '--apply', '--minNewUnknown', '4', '--minNew', '4', '--max', '60'], {
            cwd: dirname(script), detached: true, stdio: 'ignore',
        });
        child.unref();
        state.lastProfileAt = Date.now();
        return { ok: true, spawned: true, pid: child.pid };
    } catch (err) {
        return { ok: false, why: 'spawn:' + (err instanceof Error ? err.message : String(err)) };
    }
}

function auditPromises() {
    try {
        const j = readJson(join(DIR, 'promises.json'), []);
        const items = Array.isArray(j) ? j : (Array.isArray(j?.items) ? j.items : []);
        const open = items.filter((x) => !x.doneAt);
        if (!open.length) return { ok: true, open: 0 };
        const oldest = open.reduce((a, b) => (Date.parse(a.at) <= Date.parse(b.at) ? a : b));
        const days = Math.round((Date.now() - Date.parse(oldest.at)) / 86400000);
        return { ok: true, open: open.length, oldestDays: Number.isFinite(days) ? days : null, oldest: oldest.nick || '' };
    } catch { return { ok: false }; }
}

export async function runIdle({ logger } = {}) {
    if (String(process.env.QQBOT_IDLE ?? '1').trim() === '0') return { ran: false, why: 'disabled' };
    const h = new Date().getHours();
    if (h < 9 || h >= 23) return { ran: false, why: 'off-hours' };
    try {
        if (existsSync(LOCK)) {
            const age = Date.now() - statSync(LOCK).mtimeMs;
            if (age < LOCK_MS) return { ran: false, why: 'locked', ageMin: Math.round(age / 60000) };
        }
        writeFileSync(LOCK, String(Date.now()), 'utf8');
        const state = readJson(STATE, {}) || {};
        const res = {};
        res.groupInfo = await syncGroupInfo();
        if (String(process.env.QQBOT_IDLE_PROFILE ?? '1').trim() !== '0') res.profile = refreshProfiles(state);
        res.promises = auditPromises();
        state.lastRunAt = Date.now();
        writeJson(STATE, state);
        log({ ev: 'idle', ...res });
        logger?.info?.(`[idle] 闲时办事：群资料 ${res.groupInfo.groups ?? 0} 个 · 画像 ${res.profile?.spawned ? '已派发' : (res.profile?.skipped || res.profile?.why || '-')} · 账本未兑现 ${res.promises?.open ?? '?'}`);
        return { ran: true, ...res };
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        log({ ev: 'idle-error', msg });
        logger?.warn?.('[idle] 任务异常: ' + msg);
        return { ran: false, why: 'error:' + msg };
    }
}
