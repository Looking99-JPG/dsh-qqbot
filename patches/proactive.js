import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clockInline } from './clock-inject.js';
const LAYER_TRACE_FILE = process.env.QQBOT_LAYER_TRACE_FILE || join(homedir(), '.dsh-qqbot', 'layer-trace.jsonl');
function ltGate(verdict, peerId, extra) {
    if (String(process.env.QQBOT_LAYER_TRACE ?? '1').trim() === '0') return;
    try {
        const rec = { t: new Date().toISOString(), layer: 'proactive', peerId: String(peerId ?? '').slice(-12), verdict: String(verdict ?? '').slice(0, 40), short: String(extra && extra.short ? extra.short : '').slice(0, 80) };
        if (extra && extra.scope) rec.scope = String(extra.scope);
        appendFileSync(LAYER_TRACE_FILE, JSON.stringify(rec) + '\n');
    } catch {  }
}
let createUserMessage = null;
try {
    ({ createUserMessage } = await import('@deepseek-ai/dsh-llm'));
}
catch {  }
import { runIdle } from './idle-worker.js';
const {
    clearThinkStart, markProactive, setProactiveTargetId, proactiveTargetIdOf, takeProactiveSpoke,
    PROACTIVE_TURN_SOURCE_KIND, tryBeginProactiveLease, endProactiveLease, proactiveLeaseOf,
    lastHumanInboundAt, humanTurnActive,
} = await (async () => {
    try { return await import('../transport/inbound-session-record.mjs'); } catch { const flat = './inbound-' + 'session-record.mjs'; return await import(flat); }
})();
import { decideProactive, DECIDE_DEFAULTS, runtimeZoneOffsetMin } from './decide-proactive.js';
import { loadJson as wfLoadJson } from 'file:///D:/qqbot-data/星际战甲数据/lib/wf-data.mjs';
const WF_DIR = 'D:/qqbot-data/星际战甲数据/';
function readDb(p) {
    const str = String(p);
    if (str.startsWith(WF_DIR)) return wfLoadJson(str.slice(WF_DIR.length), undefined);
    return JSON.parse(readFileSync(str, 'utf8'));
}

const execFileAsync = promisify(execFile);

export const SKIP_SENTINEL = '[[SKIP]]';

const ATTEND = process.env.QQBOT_ATTEND_FILE || 'D:/qqbot-data/QQ群数据/出勤.jsonl'; 
const QUOTA_FILE = process.env.QQBOT_QUOTA_FILE || 'D:/qqbot-data/QQ群数据/额度.json';
const BALANCE_FILE = 'D:/qqbot-data/framework/balance-snapshots.jsonl';
const STATE_DIR = join(homedir(), '.dsh-qqbot');
const STATE_FILE = process.env.QQBOT_PROACTIVE_STATE_FILE || join(STATE_DIR, 'proactive-state.json'); 
const SWITCH_FILE = process.env.QQBOT_PROACTIVE_SWITCH_FILE || join(STATE_DIR, 'proactive.json'); 

const DEFAULTS = {
    perGroupPerDay: 8,      
    tickMs: 10 * 60 * 1000, 
    jitter: 0.15,
    maxChars: 120,
    contextMax: 6,          
};

function proactiveSessions() {
    if (!(globalThis.__qqProactive instanceof Map))
        globalThis.__qqProactive = new Map();
    return globalThis.__qqProactive;
}
function numEnv(name, dflt) {
    const raw = process.env[name];
    const n = raw === undefined || String(raw).trim() === '' ? NaN : Number(raw);
    return Number.isFinite(n) ? n : dflt;
}

function readJson(path, dflt) {
    try { return readDb(path); } catch { return dflt; }
}

function writeJson(path, value) {
    try {
        mkdirSync(STATE_DIR, { recursive: true });
        writeFileSync(path, JSON.stringify(value, null, 2), 'utf8');
    } catch {  }
}

function enabledNow(logger) {
    if (process.env.QQBOT_PROACTIVE === '0') return false;
    const sw = readJson(SWITCH_FILE, null);
    if (sw && sw.enabled === false) return false;
    return true;
}

function parseJsonlTail(all, bytes) {
    let text = all.length > bytes ? all.slice(all.length - bytes) : all;
    const nl = text.indexOf('\n');
    if (all.length > bytes && nl >= 0) text = text.slice(nl + 1); 
    return text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

function tailJsonl(path, bytes = 128 * 1024) {
    if (!existsSync(path)) return [];
    try { return parseJsonlTail(readFileSync(path, 'utf8'), bytes); }
    catch { return []; }
}

function tailJsonlGrow(path, startBytes, accept) {
    if (!existsSync(path)) return [];
    let all;
    try { all = readFileSync(path, 'utf8'); } catch { return []; }
    let bytes = Math.max(1, Number(startBytes) || 64 * 1024);
    for (let guard = 0; guard < 32; guard++) {
        const rows = parseJsonlTail(all, bytes);
        if (all.length <= bytes) return rows;
        let done = false;
        try { done = accept(rows) === true; } catch { done = false; }
        if (done) return rows;
        bytes *= 2;
    }
    return parseJsonlTail(all, all.length);
}

export function nextMissStreak(prev, decision) {
    if (decision === 'say') return 0;
    const n = Number(prev);
    return Math.min(20, (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0) + 1);
}

function lastBalance() {
    const lines = tailJsonl(BALANCE_FILE, 16 * 1024);
    for (let i = lines.length - 1; i >= 0; i--) {
        const t = Number(lines[i]?.total);
        if (Number.isFinite(t)) return t;
    }
    return null;
}

function quotaLeft() {
    const q = readJson(QUOTA_FILE, null);
    if (!q || !Number.isFinite(Number(q.used))) return null;
    if (q.date !== todayKey()) return 1000;
    return 1000 - Number(q.used);
}

function todayKey(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function hm(d) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const rosterFile = () => process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';
const upgradePushStatePath = () => process.env.QQBOT_UPGRADE_PUSH_STATE || join(STATE_DIR, 'upgrade-push.json');
const saidFile = () => process.env.QQBOT_SAID_FILE || 'D:/qqbot-data/QQ群数据/鲸鱼娘的家/自述/我说过的话.jsonl';
const UPGRADE_CANDIDATES = ['./build-upgrade.mjs', '../media/build-upgrade.mjs'];
const ARCHIVE_CANDIDATES = ['./build-archive.mjs', '../media/build-archive.mjs'];
const pushedPeers = new Set();
let upgradeCache = { at: 0, payload: null };

async function loadSibling(candidates) {
    for (const spec of candidates) {
        try {
            const url = import.meta.resolve(spec);
            const mod = await import(url);
            return { mod, url, file: fileURLToPath(url) };
        } catch {  }
    }
    return null;
}

export const __testQuotaLeft = quotaLeft;

export function masterOpenid() {
    const env = String(process.env.QQBOT_OWNER_OPENID || '').trim();
    if (/^[0-9A-Za-z_-]{6,64}$/.test(env)) return env;
    try {
        const j = JSON.parse(readFileSync(rosterFile(), 'utf8'));
        const entries = Object.entries(j?.members ?? {});
        const hit = entries.find(([, v]) => /主人/.test(String(v?.relation ?? '')));
        return hit && /^[0-9A-Za-z_-]{6,64}$/.test(hit[0]) ? hit[0] : '';
    } catch { return ''; }
}

export function clipSafe(s, max) {
    const t = String(s ?? '');
    const n = Math.max(0, Number(max) || 0);
    if (t.length <= n) return t;
    let end = n;
    const c = t.charCodeAt(end - 1);
    if (c >= 0xd800 && c <= 0xdbff) end -= 1;   
    return t.slice(0, Math.max(0, end));
}

export function shortWhy(why) {
    const segs = String(why ?? '').split(/[；;]/)
        .map((s) => s.replace(/现库有[^；。]*?[（(][^）)]*[）)]/g, '').replace(/^[\s：:]+|[\s：:]+$/g, '').trim())
        .filter(Boolean);
    const label = segs[0] || '';
    const rest = segs.slice(1).filter((s) => !/^耗\s/.test(s));
    const num = rest.find((s) => /\d/.test(s));
    const soft = rest.find((s) => /条件|变体|按玩法/.test(s));
    const pick = num || (soft ? soft.split(/[，,]/)[0] : '') || rest[0] || '';
    const out = (label && pick ? `${label}：${pick}` : (pick || label)).replace(/[：:]\s*$/, '').trim();
    return out.length > 52 ? `${clipSafe(out, 52)}…` : out;
}

function modLibNote(archivedAt) {
    const p = String(process.env.QQBOT_MOD_LIB_FILE || 'D:/qqbot-data/星际战甲数据/MOD-库.json').trim();
    try {
        const j = readDb(p);
        const t = Date.parse(String(j?.generatedAt ?? ''));
        const a = Date.parse(String(archivedAt ?? ''));
        if (!Number.isFinite(t) || !Number.isFinite(a) || t <= a) return '';
        const d = new Date(t);
        return `（${d.getMonth() + 1}月${d.getDate()}日 卡库进了新卡，翻你的旧档翻出来的）`;
    } catch { return ''; }
}

export function renderUpgradePush({ name, swaps, archivedAt }) {
    const s = Array.isArray(swaps) ? swaps[0] : null;
    if (!s) return '';
    const why = shortWhy(s.why);
    const note = modLibNote(archivedAt);
    const first = `🐾 ${name} 的配卡可以升了：${s.from}→${s.to}${why ? `（${why}）` : ''}${note}`;
    const second = swaps.length > 1 ? `还有 ${swaps.length - 1} 条小改，想看就说 /wf 回评 ${name}` : '';
    return [first, second].filter(Boolean).join('\n');
}

async function upgradeAudit({ logger } = {}) {
    const ttl = numEnv('QQBOT_UPGRADE_AUDIT_TTL_MS', 3600000);
    if (upgradeCache.payload && Date.now() - upgradeCache.at < ttl) return upgradeCache.payload;
    const fixture = String(process.env.QQBOT_UPGRADE_PAYLOAD_FILE || '').trim();
    let payload;
    if (fixture) {
        payload = readDb(fixture);
    } else {
        const found = await loadSibling(UPGRADE_CANDIDATES);
        if (!found) throw new Error('build-upgrade.mjs 找不到');
        const { stdout } = await execFileAsync(process.execPath, [found.file], {
            timeout: numEnv('QQBOT_UPGRADE_TIMEOUT_MS', 90000),
            maxBuffer: 16 * 1024 * 1024,
            encoding: 'utf8',
            windowsHide: true,
        });
        payload = JSON.parse(stdout);
    }
    if (!payload || !Array.isArray(payload.records)) throw new Error('回评器输出缺 records 数组');
    upgradeCache = { at: Date.now(), payload };
    return payload;
}

export function __resetUpgradePushForTest() {
    upgradeCache = { at: 0, payload: null };
    pushedPeers.clear();
}

function readPushState() {
    const s = readJson(upgradePushStatePath(), {});
    return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
}

export function markUpgradeTried(key, { spoke = false, now = Date.now() } = {}) {
    if (!key) return;
    const st = readPushState();
    const cur = st[key] && typeof st[key] === 'object' ? st[key] : {};
    st[key] = { ...cur, lastTryAt: now, ...(spoke ? { pushedAt: now } : {}) };
    const cutoff = now - 90 * 86400000;
    for (const k of Object.keys(st)) {
        const t = Number(st[k]?.pushedAt || st[k]?.lastTryAt || 0);
        if (t && t < cutoff) delete st[k];
    }
    writeJson(upgradePushStatePath(), st);
}

export async function pickUpgradePush({ logger, now = Date.now() } = {}) {
    if (String(process.env.QQBOT_UPGRADE_PUSH ?? '0').trim() !== '1') return null;
    const master = masterOpenid();
    if (!master) return null;
    const archive = await loadSibling(ARCHIVE_CANDIDATES);
    if (!archive?.mod?.recordsForOwner) {
        logger?.warn?.('[proactive] 可升级推送：build-archive.mjs 不在，跳过');
        return null;
    }
    let rows;
    try { rows = archive.mod.recordsForOwner(master); }
    catch (e) { logger?.warn?.('[proactive] 可升级推送：读档案失败 ' + (e instanceof Error ? e.message : String(e))); return null; }
    if (!rows.length) return null;   

    let payload;
    try { payload = await upgradeAudit({ logger }); }
    catch (e) {
        logger?.warn?.('[proactive] 可升级推送：回评器失败，静默不推 —— ' + (e instanceof Error ? e.message : String(e)).slice(0, 120));
        return null;
    }
    const byName = new Map();
    for (const r of payload.records) {
        const k = String(r?.name ?? '').trim().toLowerCase();
        if (!k) continue;
        const prev = byName.get(k);
        if (!prev || String(r?.archivedAt ?? '') > String(prev?.archivedAt ?? '')) byName.set(k, r);
    }
    const state = readPushState();
    const cooldown = numEnv('QQBOT_UPGRADE_PUSH_DAYS', 7) * 86400000;
    const retryGap = numEnv('QQBOT_UPGRADE_PUSH_RETRY_H', 24) * 3600000;
    for (const row of rows) {
        const up = byName.get(String(row?.name ?? '').trim().toLowerCase());
        if (!up || up.verdict !== '可升级') continue;
        const swaps = Array.isArray(up.swaps) ? up.swaps : [];
        if (!swaps.length) continue;
        const key = [row.kind || up.kind || 'frame', row.name, row.at || ''].join('|');
        const st = state[key] && typeof state[key] === 'object' ? state[key] : {};
        if (Number(st.pushedAt || 0) && now - Number(st.pushedAt) < cooldown) continue;
        if (Number(st.lastTryAt || 0) && now - Number(st.lastTryAt) < retryGap) continue;
        const text = renderUpgradePush({ name: row.name, swaps, archivedAt: row.at });
        if (!text) continue;
        return { key, name: row.name, text, kind: row.kind || up.kind, at: row.at };
    }
    return null;
}

export function upgradePrompt(timeText, text) {
    return `（自主时间 ${timeText}。你现在要主动跟群里说一件事，原样说出来就行：\n`
        + `${text}\n`
        + `要求：只输出上面那一行（若有第二行也一起），别改字；不要加标题、列表、加粗，不要解释你为什么说，也别再问问题。\n`
        + `如果你觉得此刻确实不该说，只输出 ${SKIP_SENTINEL}。）`;
}

export function attachProactiveMemeMaterial(prompt, gwProactive, upg = false) {
    if (upg || !gwProactive) return prompt;
    const marker = '你可以选择接一句，也可以选择不说。';
    return String(prompt).includes(marker)
        ? String(prompt).replace(marker, `${gwProactive}\n\n${marker}`)
        : String(prompt) + '\n\n' + gwProactive;
}

export function MentionedToBot(text) {
    return /\(@you\)/i.test(String(text || ''));
}

export function startProactive({ ctx, manager, config, logger }) {    const every = numEnv('QQBOT_PROACTIVE_TICK_MIN', DEFAULTS.tickMs / 60000) * 60000;
    const perGroup = numEnv('QQBOT_PROACTIVE_PER_GROUP_DAY', DEFAULTS.perGroupPerDay);
    const startHour = numEnv('QQBOT_PROACTIVE_START_HOUR', DECIDE_DEFAULTS.startHour);
    const endHour = numEnv('QQBOT_PROACTIVE_END_HOUR', DECIDE_DEFAULTS.endHour);
    const startDelayMs = numEnv('QQBOT_PROACTIVE_START_DELAY_MIN', 5) * 60000;
    let stopped = false;
    let timer;

    const minGapMinutes = () => {
        const raw = process.env.QQBOT_PROACTIVE_MIN_GAP_MIN;
        const rawMs = process.env.QQBOT_PROACTIVE_MIN_GAP_MS;
        const m = Number(raw);
        const ms = Number(rawMs);
        if (raw !== undefined && String(raw).trim() !== '' && Number.isFinite(m) && m >= 0) return m;
        if (rawMs !== undefined && String(rawMs).trim() !== '' && Number.isFinite(ms) && ms >= 0) return ms / 60000;
        return DECIDE_DEFAULTS.minGapMin;
    };

    const tick = async () => {
        if (stopped) return;
        const now = new Date();

        const tail = tailJsonl(ATTEND, 128 * 1024);

        const state = readJson(STATE_FILE, {}) || {};
        const day = todayKey(now);
        const dayState = state[day] && typeof state[day] === 'object' ? state[day] : {};
        const lastByPeer = {};
        for (const [k, v] of Object.entries(dayState)) lastByPeer[k] = Number(v?.lastAt || 0);

        const dec = decideProactive({
            now: now.getTime(),
            startHour,
            endHour,
            enabled: enabledNow(logger),
            balance: lastBalance(),
            balanceFloor: numEnv('QQBOT_PROACTIVE_BALANCE_FLOOR', DECIDE_DEFAULTS.balanceFloor),
            quotaLeft: quotaLeft(),
            quotaReserve: numEnv('QQBOT_PROACTIVE_QUOTA_RESERVE', DECIDE_DEFAULTS.quotaReserve),
            messages: tail,
            recencyMin: numEnv('QQBOT_PROACTIVE_RECENCY_MIN', DECIDE_DEFAULTS.recencyMin),
            minGapMin: minGapMinutes(),
            lastSpokeAtByPeer: lastByPeer,
            timeZoneOffsetMin: runtimeZoneOffsetMin(),
        });
        try {
            const isQuiet = dec.action === 'skip' && dec.reason === 'quiet';
            if (!isQuiet) ltGate(dec.action === 'skip' ? 'drop' : 'pass', dec.peerId, { scope: 'group', short: 'why=' + String(dec.reason || dec.action) });
        } catch {  }
        if (dec.action === 'skip') {
            if (dec.reason === 'quiet') {
                try { await runIdle({ logger }); }
                catch (err) { logger.warn('[idle] 任务异常（不影响探针）: ' + (err instanceof Error ? err.message : String(err))); }
            } else if (dec.reason === 'balance' || dec.reason === 'quota' || dec.reason === 'gap') {
                logger.info('[proactive] skip: ' + dec.reason);
            }
            return;
        }
        const peerId = dec.peerId;
        const rows = dec.rows;
        const g = dayState[peerId] || { count: 0, lastAt: 0 };

        const afterSpeakMin = numEnv('QQBOT_PROACTIVE_AFTER_SPEAK_MIN', 10);
        if (afterSpeakMin > 0) {
            let lastMine = 0;
            try {
                const cutoff = Date.now() - afterSpeakMin * 60000;
                const isOwnSpoke = (r) => {
                    if (!r || typeof r.text !== 'string') return false;
                    if (!String(r.peerId || '').endsWith(peerId)) return false;
                    if (String(r.text).trim() === '' || isSkipReply(String(r.text))) return false;
                    return Number.isFinite(Date.parse(String(r.t || '')));
                };
                const rows = tailJsonlGrow(saidFile(), 64 * 1024, (rs) => {
                    if (rs.some(isOwnSpoke)) return true;
                    let oldest = Infinity;
                    for (const r of rs) {
                        const t = Date.parse(String(r?.t || ''));
                        if (Number.isFinite(t) && t < oldest) oldest = t;
                    }
                    return oldest <= cutoff;
                });
                for (const r of rows) {
                    if (!isOwnSpoke(r)) continue;
                    const t = Date.parse(String(r.t || ''));
                    if (Number.isFinite(t) && t > lastMine) lastMine = t;
                }
            } catch {  }
            if (lastMine && Date.now() - lastMine < afterSpeakMin * 60000) {
                const mins = Math.round((Date.now() - lastMine) / 6000) / 10;
                try { ltGate('drop', peerId, { scope: 'group', short: 'why=just-spoke ' + mins + 'min' }); } catch {  }
                logger.info('[proactive] skip: just-spoke ' + mins + 'min（本群她自己刚说过话）');
                return;
            }
        }

        let scoreMissNext; 
        try {
            const { scoreProactive } = await import(process.env.QQBOT_PROACTIVE_SCORE_URL || new URL('./proactive-score.js', import.meta.url).href);
            const _recentSince = now.getTime() - 10 * 60000;
            const _recent = Array.isArray(tail) ? tail.filter((x) => {
                const t = typeof x?.t === 'number' ? x.t : Date.parse(String(x?.t || ''));
                return Number.isFinite(t) && t >= _recentSince;
            }).length : 0;
            const _lastSpoke = Math.max(0, ...Object.values(lastByPeer).map(Number));
            const _missPrev = Number(state.__misses?.[peerId] || 0) || 0;
            const _sc = scoreProactive({
                now: now.getTime(),
                hour: now.getHours(),
                recentMsgs: _recent,
                misses: _missPrev,
                hoursSinceLastSpoke: _lastSpoke ? (now.getTime() - _lastSpoke) / 3600000 : undefined,
            });
            try {
                ltGate('score', peerId, { scope: 'group', short: 'score ' + _sc.why + ' dryRun=' + (process.env.QQBOT_PROACTIVE_SCORE_ENFORCE === '1' ? 0 : 1) });
            } catch {  }
            scoreMissNext = nextMissStreak(_missPrev, _sc.decision);
        } catch (_) {  }

        let upg = null;
        if (!pushedPeers.has(peerId)) {
            try { upg = await pickUpgradePush({ logger, now: Date.now() }); }
            catch (err) { logger.warn('[proactive] 可升级候选异常（静默）: ' + (err instanceof Error ? err.message : String(err))); }
        }

        const recent = rows.slice(-DEFAULTS.contextMax)
            .filter((r) => !MentionedToBot(String(r.text || '')))
            .map((r) => {
            const t = hm(new Date(Date.parse(r.t)));
            const who = r.nick || '群友';
            return `[${t}] ${who}：${clipSafe(String(r.text).replace(/\s+/g, ' '), 80)}`;
        }).join('\n');

        const selfHist = numEnv('QQBOT_PROACTIVE_SELFHIST', 1) === 0 ? [] : (() => {
            try {
                const ownSpoken = (r) => r && typeof r.text === 'string'
                    && String(r.peerId || '').endsWith(peerId)
                    && String(r.text).trim() !== ''
                    && !isSkipReply(String(r.text));
                return tailJsonlGrow(saidFile(), 64 * 1024, (rs) => rs.filter(ownSpoken).length >= 4)
                    .filter(ownSpoken)
                    .slice(-4)
                    .map((r) => {
                        const t = Number.isFinite(Date.parse(r.t)) ? hm(new Date(Date.parse(r.t))) : '--:--';
                        return `- [${t}] ${clipSafe(String(r.text).replace(/\s+/g, ' '), 60)}`;
                    });
            }
            catch { return []; }
        })();

        const clockRaw = clockInline(now);
        const stampNow = clockRaw || hm(now);
        const prompt = upg ? upgradePrompt(stampNow, upg.text) : `（自主时间 ${stampNow}。没有人点你名，也没人问你问题。\n`
            + `群里最近 10 分钟的消息：\n${recent}\n\n`
            + (selfHist.length > 0
                ? `你自己刚才在本群说过的话（**别再说一遍同样的话，也别重复同样的结论**）：\n${selfHist.join('\n')}\n\n`
                : '')
            + `你可以选择接一句，也可以选择不说。\n`
            + `- 想接：就只输出你要说的那一句（1~2 个短句，中文，像真人插话；别问长问题、别总结、别复述原话、别提「自主」两个字）。\n`
            + (selfHist.length > 0
                ? `- 你要说的跟上面「你自己刚说过的」是**同一个意思** ⇒ 别说，只输出 ${SKIP_SENTINEL}（六个符号，后面一个字都别跟）。\n`
                : '')
            + `- 不想接：只输出 ${SKIP_SENTINEL} （六个符号，别的什么都不要写）。\n`
            + `只发文字：这一轮不许发语音/表情包/图片/文件（那些只在真人开口要时才发）。\n`
            + `注意：群里刚才没人叫你，插话要轻；没内容就别说。）`;

        try {
            appendFileSync(process.env.QQBOT_INJECTION_LOG || 'D:/qqbot-data/QQ群数据/injection-log.jsonl',
                JSON.stringify({
                    t: new Date().toISOString(),
                    type: 'proactive-clock',
                    scope: 'group',
                    peerId,
                    clock: clockRaw,
                    stamp: stampNow,
                }) + '\n');
        }
        catch {  }

        if (proactiveLeaseOf('group', peerId)) {
            try { ltGate('drop', peerId, { scope: 'group', short: 'why=yield-lease' }); } catch {  }
            logger.info('[proactive] skip: A 正有主动轮在跑（yield-lease）');
            return;
        }
        const __yieldMs = numEnv('QQBOT_PROACTIVE_YIELD_MS', 60000);
        const __lastHuman = lastHumanInboundAt('group', peerId);
        if (humanTurnActive('group', peerId) > 0 || (__yieldMs > 0 && __lastHuman > 0 && Date.now() - __lastHuman < __yieldMs)) {
            try { ltGate('drop', peerId, { scope: 'group', short: 'why=yield-human' }); } catch {  }
            logger.info('[proactive] skip: 真人优先让路（刚有真人入站 / 真人轮进行中）');
            return;
        }
        let acquired;
        try {
            acquired = typeof manager.acquireProactiveSession === 'function'
                ? manager.acquireProactiveSession('group', peerId)
                : (() => {
                    const rec = manager.getSessionRecord?.('group', peerId);
                    return rec ? { ok: true, record: rec } : { ok: false, reason: 'no-session' };
                })();
        } catch (err) {
            logger.warn('[proactive] 取 A 会话失败: ' + (err instanceof Error ? err.message : String(err)));
            acquired = { ok: false, reason: 'error' };
        }
        if (!acquired || acquired.ok !== true || !acquired.record || !acquired.record.agent) {
            const why = String(acquired?.reason || 'unavailable');
            try { ltGate('drop', peerId, { scope: 'group', short: 'why=yield-' + why }); } catch {  }
            logger.info(`[proactive] skip: A 会话不可用（${why}）—— 本轮不主动、不新开 #proactive`);
            return;
        }
        const record = acquired.record;
        const lease = tryBeginProactiveLease('group', peerId, record.sessionId, Date.now());
        if (!lease) {
            try { ltGate('drop', peerId, { scope: 'group', short: 'why=yield-lease' }); } catch {  }
            logger.info('[proactive] skip: 主动租约被占用（yield-lease）');
            return;
        }
        let gwProactive = '';
        if (!upg) {
            try {
                const gw = await import('./gengwiki-core.js');
                const c = await gw.getGengwikiClient();
                gwProactive = await gw.proactiveMemeHint(c, recent + (selfHist.length ? '\n' + selfHist.join('\n') : ''), { limit: 6, timeoutMs: 2500 });
                if (typeof gwProactive !== 'string') gwProactive = '';
            } catch (err) {
                logger.warn('[proactive] 梗Wiki 主动素材异常（静默，本轮照常起轮、不带梗）: ' + (err instanceof Error ? err.message : String(err)));
                gwProactive = '';
            }
        }
        const finalPrompt = attachProactiveMemeMaterial(prompt, gwProactive, !!upg);
        const registry = proactiveSessions();
        registry.set(record.sessionId, { spoke: false });
        try {
            const __proactiveSource = { kind: PROACTIVE_TURN_SOURCE_KIND };
            const userMsg = typeof createUserMessage === 'function'
                ? createUserMessage({ content: [{ type: 'text', text: finalPrompt }], source: __proactiveSource })
                : { content: [{ type: 'text', text: finalPrompt }], source: __proactiveSource };
            record.agent.followup(userMsg);
            await record.agent.whenIdle();
        }
        catch (err) {
            logger.warn('[proactive] turn 失败: ' + (err instanceof Error ? err.message : String(err)));
        }
        finally {
            endProactiveLease(lease);
        }

        const info = registry.get(record.sessionId);
        registry.delete(record.sessionId);
        const __proactiveSpokeMark = takeProactiveSpoke(record);
        const spoke = info?.spoke === true || __proactiveSpokeMark;

        let upgMark = '';
        if (upg) {
            try {
                markUpgradeTried(upg.key, { spoke });
                if (spoke) {
                    pushedPeers.add(peerId);
                    upgMark = ` upgrade=pushed:${upg.name}`;
                }
            } catch (err) { logger.warn('[proactive] 可升级状态写入失败: ' + (err instanceof Error ? err.message : String(err))); }
        }
        dayState[peerId] = { count: Number(g.count || 0) + (spoke ? 1 : 0), lastAt: spoke ? Date.now() : g.lastAt || 0, lastProbeAt: Date.now() };
        state[day] = dayState;
        if (scoreMissNext !== undefined) {
            if (!state.__misses || typeof state.__misses !== 'object' || Array.isArray(state.__misses)) state.__misses = {};
            state.__misses[peerId] = scoreMissNext;
        }
        for (const k of Object.keys(state)) if (k < todayKey(new Date(Date.now() - 7 * 86400000))) delete state[k];
        writeJson(STATE_FILE, state);
        logger.info(`[proactive] probe peer=${peerId} spoke=${spoke} day=${day} count=${dayState[peerId].count}/${perGroup}`
            + (info?.lastReason !== undefined ? ` why=${info.lastReason} len=${info.lastLen} head=${JSON.stringify(String(info.lastHead || '').slice(0, 40))}` : ' why=(未走到出站闸)')
            + (upg ? ` upgrade=${upg.name}` : '') + upgMark);
    };

    const schedule = () => {
        const jitter = 1 + (Math.random() * 2 - 1) * DEFAULTS.jitter;
        timer = setTimeout(async () => {
            try { await tick(); } catch (err) { logger.warn('[proactive] tick 异常: ' + (err instanceof Error ? err.message : String(err))); }
            if (!stopped) schedule();
        }, Math.round(every * jitter));
        timer.unref?.();
    };

    timer = setTimeout(() => {
        if (stopped)
            return;
        void tick().catch((err) => logger.warn('[proactive] 首探异常: ' + (err instanceof Error ? err.message : String(err)))).finally(() => { if (!stopped) schedule(); });
    }, startDelayMs);
    timer.unref?.();
    const gapMin = Number(process.env.QQBOT_PROACTIVE_MIN_GAP_MIN) > 0 ? Number(process.env.QQBOT_PROACTIVE_MIN_GAP_MIN) : DECIDE_DEFAULTS.minGapMin;
    const tickMin = Math.round(every / 60000);
    logger.info("[proactive] 已启用 · 无日配额 · gap>=" + gapMin + "min(受 tick 约束) · tick=" + tickMin + "min · 热开关 " + SWITCH_FILE);

    return () => {
        stopped = true;
        if (timer !== undefined) clearTimeout(timer);
    };
}

export function isSkipReply(text) {
    const t = String(text ?? '').trim();
    return t === '' || t === SKIP_SENTINEL || t.startsWith(SKIP_SENTINEL);
}


export function analysisBlocksText(content) {
    const parts = [];
    for (const b of Array.isArray(content) ? content : []) {
        if (!b || typeof b !== 'object') continue;
        const type = String(b.type ?? '').toLowerCase();
        if (type === 'text' || type === 'tool_use' || type === 'tool_result' || type === 'image') continue;
        const looksAnalysis = /think|reason|analysis/.test(type)
            || typeof b.thinking === 'string' || typeof b.reasoning === 'string';
        if (!looksAnalysis) continue;
        const t = typeof b.thinking === 'string' ? b.thinking
            : (typeof b.reasoning === 'string' ? b.reasoning : (typeof b.text === 'string' ? b.text : ''));
        if (String(t).trim()) parts.push(String(t));
    }
    return parts.join('\n');
}

export function looksLikeInternalNote(line) {
    const s = String(line ?? '').trim();
    if (!s) return true;
    if (/^\s*\[[^\]]{1,40}\]/.test(s)) return true;                        
    if (/(不必|不用|不需要|不该|无需|没必要)(接|回|答|理)/.test(s)) return true;  
    if (/(是在问|在问谁|问的是谁|该不该|要不要接|不接|不搭腔)/.test(s)) return true;
    if (/^\s*(SKIP|skip|跳过)/.test(s)) return true;
    return false;
}

export function proactiveFallbackText({ finalText = '', analysisText = '' } = {}) {
    const final = String(finalText ?? '').trim();
    if (final) return final;
    const lines = String(analysisText ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!lines.length) return '';
    const last = lines[lines.length - 1];
    if (isSkipReply(last)) return '';
    if (looksLikeInternalNote(last)) return '';
    return last;
}

export function proactiveMentionTarget(ids) {
    if (!Array.isArray(ids) || ids.length !== 1) return '';
    return String(ids[0] ?? '').trim();
}

export function rememberProactiveTarget(record, ids) {
    if (!record || typeof record !== 'object') return '';
    if (String(proactiveTargetIdOf(record) || '')) return '';
    const one = proactiveMentionTarget(ids);
    if (one) setProactiveTargetId(record, one);
    return one;
}


const isMainProactive = (() => {
    try { return /(proactive\.js|[/\\]proactive\.js)$/.test((process.argv[1] || '').replace(/\\/g, '/')); } catch { return false; }
})();

if (isMainProactive && process.argv.includes('--selftest')) {
    const { mkdtempSync, writeFileSync: wf, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { fileURLToPath: f2p } = await import('node:url');
    const { dirname: dn, join: jn } = await import('node:path');

    const TMP = mkdtempSync(jn(tmpdir(), 'wf-upg-'));
    const MASTER = 'FAKE0000000000000000000000000005';
    const OTHER = 'FAKE0000000000000000000000000004';
    const ARCH = jn(TMP, 'archive.jsonl');
    const PAY = jn(TMP, 'payload.json');
    const ST = jn(TMP, 'push-state.json');
    const ROSTER = jn(TMP, 'roster.json');
    process.env.QQBOT_BUILD_ARCHIVE = ARCH;
    process.env.QQBOT_UPGRADE_PAYLOAD_FILE = PAY;
    process.env.QQBOT_UPGRADE_PUSH_STATE = ST;
    process.env.QQBOT_OWNER_OPENID = MASTER;
    delete process.env.QQBOT_UPGRADE_PUSH;

    let pass = 0, fail = 0;
    const ok = (c, m) => { if (c) { pass++; console.log('  ✅ ' + m); } else { fail++; console.error('  ❌ ' + m); } };
    const warns = [];
    const logger = { info() { }, warn: (m) => warns.push(String(m)), debug() { } };

    const writeArchive = (rows) => wf(ARCH, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
    const writePayload = (records) => wf(PAY, JSON.stringify({ generatedAt: new Date().toISOString(), summary: {}, records }), 'utf8');

    console.log('== T0 默认关：没显式开 QQBOT_UPGRADE_PUSH ⇒ 不推库更新 ==');
    __resetUpgradePushForTest();
    ok((await pickUpgradePush({ logger })) === null, 'QQBOT_UPGRADE_PUSH 未设 ⇒ null（不跑回评器、不推）');
    process.env.QQBOT_UPGRADE_PUSH = '1'; 

    console.log('== T1 正控：主人 owner + 可升级 ⇒ 推 ==');
    writeArchive([
        { at: '2026-10-18T10:00:00.000Z', kind: 'frame', name: 'Gauss Prime', owner: MASTER, ownerSource: 'inbound-weakmap', mods: [] },
        { at: '2026-10-18T09:00:00.000Z', kind: 'frame', name: 'Hildryn', owner: OTHER, ownerSource: 'inbound-weakmap', mods: [] },
        { at: '2026-10-17T09:00:00.000Z', kind: 'frame', name: '逐枭', mods: [] },   
    ]);
    writePayload([
        { index: 1, kind: 'frame', name: 'Gauss Prime', verdict: '可升级', archivedAt: '2026-10-18T10:00:00.000Z', swaps: [{ from: 'Stretch', to: 'Archon Stretch', why: '同名强化版：现库有 执刑官 延伸（Archon Stretch）；技能范围 45% → 60%；耗 14 → 16' }] },
        { index: 2, kind: 'frame', name: 'Hildryn', verdict: '可升级', archivedAt: '2026-10-18T09:00:00.000Z', swaps: [{ from: 'Redirection', to: 'Primed Redirection', why: '同名强化版' }] },
        { index: 3, kind: 'frame', name: '逐枭', verdict: '可升级', archivedAt: '2026-10-17T09:00:00.000Z', swaps: [{ from: 'a', to: 'b', why: 'x' }] },
    ]);
    try { rmSync(ST, { force: true }); } catch { }
    __resetUpgradePushForTest();
    const hit = await pickUpgradePush({ logger });
    ok(!!hit, '挑到一条可推的');
    ok(hit?.name === 'Gauss Prime', '推的是主人自己那套（' + hit?.name + '）');
    ok(/^🐾 /.test(hit?.text || ''), '文案以 🐾 开头');
    ok(/可以升了/.test(hit?.text || ''), '文案含「可以升了」');
    ok(/Stretch→Archon Stretch/.test(hit?.text || ''), '文案含「旧卡→新卡」');
    ok(/技能范围 45% → 60%/.test(hit?.text || ''), '理由带数值变化（压缩后）');
    const lines = String(hit?.text || '').split('\n');
    ok(lines.length <= 2, `文案 ≤2 句（实际 ${lines.length} 行）`);
    ok(!/\*\*|^#|\|/.test(hit?.text || ''), '无 markdown 加粗/标题/表格');
    ok(String(hit?.text || '').length <= 120, '长度 ≤120 字（实际 ' + String(hit?.text || '').length + '）');

    console.log('== T2 负控①：owner 不匹配 ⇒ 不推 ==');
    __resetUpgradePushForTest();
    process.env.QQBOT_OWNER_OPENID = 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF';
    ok((await pickUpgradePush({ logger })) === null, '主人换成一个没档案的 openid ⇒ null');
    process.env.QQBOT_OWNER_OPENID = MASTER;

    console.log('== T3 负控②：判定不是「可升级」⇒ 不推 ==');
    __resetUpgradePushForTest();
    writePayload([
        { index: 1, kind: 'frame', name: 'Gauss Prime', verdict: '无变化', archivedAt: '2026-10-18T10:00:00.000Z', swaps: [{ from: 'a', to: 'b', why: 'x' }] },
    ]);
    ok((await pickUpgradePush({ logger })) === null, 'verdict=无变化 ⇒ null');

    console.log('== T4 负控③：7 天内已推过 ⇒ 不推；>7 天再推 ==');
    __resetUpgradePushForTest();
    writePayload([
        { index: 1, kind: 'frame', name: 'Gauss Prime', verdict: '可升级', archivedAt: '2026-10-18T10:00:00.000Z', swaps: [{ from: 'Stretch', to: 'Archon Stretch', why: '同名强化版' }] },
    ]);
    const first = await pickUpgradePush({ logger });
    ok(!!first, '先拿到待推项（用于写冷却）');
    markUpgradeTried(first.key, { spoke: true });
    __resetUpgradePushForTest();
    ok((await pickUpgradePush({ logger })) === null, '刚推过（pushedAt=now）⇒ null');
    const st = readDb(ST);
    for (const k of Object.keys(st)) st[k] = { pushedAt: Date.now() - 9 * 86400000 };
    wf(ST, JSON.stringify(st), 'utf8');
    __resetUpgradePushForTest();
    ok(!!(await pickUpgradePush({ logger })), '9 天前推过 ⇒ 可以再推');

    console.log('== T5 回评器失败（缺件/非 JSON）⇒ 静默不推 + warn ==');
    __resetUpgradePushForTest();
    process.env.QQBOT_UPGRADE_PAYLOAD_FILE = jn(TMP, 'nope.json');
    const quiet = await pickUpgradePush({ logger });
    ok(quiet === null, '回评器读不到 ⇒ 不推（绝不发半截话）');
    ok(warns.some((w) => /回评器失败/.test(w)), '留了 warn 日志（' + (warns.find((w) => /回评器失败/.test(w)) || '').slice(0, 60) + '）');
    process.env.QQBOT_UPGRADE_PAYLOAD_FILE = PAY;

    console.log('== T6 主人 openid 从 成员.json 读（不硬编码）==');
    wf(ROSTER, JSON.stringify({ members: { [MASTER]: { call: '阿明', relation: '主人' }, [OTHER]: { call: '群友丙', relation: '朋友' } } }), 'utf8');
    const savedOwner = process.env.QQBOT_OWNER_OPENID;
    delete process.env.QQBOT_OWNER_OPENID;
    const savedRoster = process.env.QQBOT_ROSTER_FILE;
    process.env.QQBOT_ROSTER_FILE = ROSTER;
    ok(masterOpenid() === MASTER, '从 roster 的 relation=主人 条目读出 openid');
    process.env.QQBOT_OWNER_OPENID = OTHER;
    ok(masterOpenid() === OTHER, 'env QQBOT_OWNER_OPENID 优先');
    if (savedOwner === undefined) delete process.env.QQBOT_OWNER_OPENID; else process.env.QQBOT_OWNER_OPENID = savedOwner;
    if (savedRoster === undefined) delete process.env.QQBOT_ROSTER_FILE; else process.env.QQBOT_ROSTER_FILE = savedRoster;

    console.log('== T7 既有行为：startProactive 构造不抛、能 stop ==');
    const stop = startProactive({ ctx: { get: () => undefined }, manager: {}, config: {}, logger });
    ok(typeof stop === 'function', '返回 stop()');
    stop();

    console.log('== T8 prompt 口径（保留 自主时间 / [[SKIP]]，别破坏既有探针语义）==');
    const pr = upgradePrompt('21:05', '🐾 X 的配卡可以升了：a→b');
    ok(pr.includes('自主时间 21:05') && pr.includes(SKIP_SENTINEL), 'prompt 带自主时间 + [[SKIP]]');
    ok(pr.includes('🐾 X 的配卡可以升了'), 'prompt 把要说的那句原样带进去');

    console.log('== T9 库更新说明腿（modLibNote：库新于档才解释，宁缺不编）==');
    const libFile = jn(TMP, 'modlib.json');
    const savedLib = process.env.QQBOT_MOD_LIB_FILE;
    process.env.QQBOT_MOD_LIB_FILE = libFile;
    wf(libFile, JSON.stringify({ generatedAt: '2026-11-01T10:00:00.000Z' }), 'utf8');
    const pushNew = renderUpgradePush({ name: 'Saryn Prime', swaps: [{ from: 'Stretch', to: 'Archon Stretch', why: '同名强化版' }], archivedAt: '2026-10-20T15:46:00.000Z' });
    ok(pushNew.includes('11月1日 卡库进了新卡'), '库(11-01) 新于档(10-20) ⇒ 带说明（' + pushNew.slice(-30) + '）');
    wf(libFile, JSON.stringify({ generatedAt: '2026-10-01T10:00:00.000Z' }), 'utf8');
    const pushOld = renderUpgradePush({ name: 'Saryn Prime', swaps: [{ from: 'Stretch', to: 'Archon Stretch', why: '同名强化版' }], archivedAt: '2026-10-20T15:46:00.000Z' });
    ok(!pushOld.includes('卡库进了新卡'), '库(10-01) 旧于档(10-20) ⇒ 不解释（宁缺不编）');
    const pushNoTime = renderUpgradePush({ name: 'X', swaps: [{ from: 'a', to: 'b', why: '' }] });
    ok(!pushNoTime.includes('卡库进了新卡'), '无 archivedAt ⇒ 不解释不抛');
    if (savedLib === undefined) delete process.env.QQBOT_MOD_LIB_FILE; else process.env.QQBOT_MOD_LIB_FILE = savedLib;

    console.log('== T10 梗Wiki 主动素材拼装（行为指令之前；升级轮/空素材不掺）==');
    const basePrompt = `（自主时间 21:05。没有人点你名。）\n群里最近 10 分钟的消息：\n[M] 群友：今天好累\n你可以选择接一句，也可以选择不说。\n只发文字：这一轮不许发语音/表情包/图片/文件。`;
    const withGw = attachProactiveMemeMaterial(basePrompt, '〔梗Wiki·主动发言可选素材〕\n<memes>测试梗</memes>', false);
    ok(withGw.includes('测试梗') && withGw.indexOf('测试梗') < withGw.indexOf('你可以选择接一句'), '素材拼在行为指令之前');
    ok(attachProactiveMemeMaterial(basePrompt, '测试梗', true) === basePrompt, '升级推送轮不掺梗');
    ok(attachProactiveMemeMaterial(basePrompt, '', false) === basePrompt, '空素材原样返回');

    try { rmSync(TMP, { recursive: true, force: true }); } catch { }
    console.log(`\n${fail ? '❌' : '✅'} selftest: ${pass} 绿 / ${fail} 红`);
    process.exit(fail ? 1 : 0);
}
