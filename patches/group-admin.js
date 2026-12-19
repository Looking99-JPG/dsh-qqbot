import { readFileSync, appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const GROUP_ADMIN_TOOL_NAME = 'qqbot_group_admin';
export const MAX_MUTE_SECONDS = 2_592_000;
export const MAX_BATCH = 20;

const ROSTER = () => process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';
const LOG_FILE = () => process.env.QQBOT_GROUP_ADMIN_LOG || join(homedir(), '.dsh-qqbot', 'group-admin.jsonl');

const ON = ['1', 'on', 'true', 'yes'];
const envOn = () => {
    const raw = String(process.env.QQBOT_GROUP_ADMIN ?? '1').trim().toLowerCase();
    if (raw === '0' || raw === 'off' || raw === 'false' || raw === 'no') return false;
    return ON.includes(raw) || raw === '';
};

const clip = (s, n = 60) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

function writeLog(row) {
    try {
        const f = LOG_FILE();
        mkdirSync(dirname(f), { recursive: true });
        appendFileSync(f, JSON.stringify(row) + '\n', 'utf8');
    } catch {  }
}

export function resolveInnGroup(file = ROSTER()) {
    try {
        const raw = JSON.parse(readFileSync(file, 'utf8'));
        const g = raw?.group;
        const list = Array.isArray(g) ? g : (g && typeof g === 'object' ? [g] : []);
        for (const it of list) {
            const name = String(it?.name ?? '');
            const openid = String(it?.openid ?? '').trim();
            if (openid && name.includes('示例群')) return { openid, name };
        }
        return null;
    } catch {
        return null;
    }
}

export function rfc3339(ms) {
    const d = new Date(ms + 8 * 3600 * 1000).toISOString().replace('Z', '');
    return `${d.slice(0, 19)}+08:00`;
}

let __protectDefaultImport = (spec) => import(spec);
async function __importFirst(importModule, specs) {
    for (const spec of specs) {
        try { const m = await importModule(spec); if (m) return m; } catch {  }
    }
    return null;
}
export async function protectedSet({ env = process.env, importModule = __protectDefaultImport } = {}) {
    const out = new Set();
    const add = (v) => {
        const s = String(v ?? '').trim().toUpperCase();
        if (/^[0-9A-Za-z_-]{4,64}$/.test(s)) out.add(s);
    };
    for (const k of ['QQBOT_OWNER_OPENID', 'QQBOT_BOT_OPENID', 'QQBOT_GROUP_ADMIN_PROTECT']) {
        for (const v of String(env?.[k] ?? '').split(',')) add(v);
    }
    try {
        const pro = await __importFirst(importModule, ['../features/proactive.js', './proactive.js']);
        if (typeof pro?.masterOpenid === 'function') add(pro.masterOpenid());
    } catch {  }
    try {
        const ia = await __importFirst(importModule, ['../transport/injector-attribution.mjs', './injector-attribution.mjs']);
        if (typeof ia?.botOpenid === 'function') add(ia.botOpenid());
    } catch {  }
    return out;
}

const REST = {
    joinList: (gid) => `/v2/groups/${gid}/join_request_list`,
    approval: (gid, oid) => `/v2/groups/${gid}/approval_join_request/${oid}`,
    mute: (gid) => `/v2/groups/${gid}/restrict_chat_setting`,
};

function whyOf(err) {
    const s = String(err?.message ?? err);
    if (/11253/.test(s)) return 'app-not-whitelisted';
    if (/11703/.test(s)) return 'bot-not-admin';
    if (/11293/.test(s)) return 'bot-not-in-group';
    if (/11704|禁言/.test(s)) return 'mute-rejected';
    return 'platform-error';
}

export function registerGroupAdminTool(ctx, logger, env = {}) {
    if (!envOn()) {
        logger.info('im-qqbot: qqbot_group_admin 未注册（QQBOT_GROUP_ADMIN=0/off/false/no；2026-12-07 起默认开）');
        return false;
    }
    const tools = ctx.get('tools');
    if (!tools?.register) {
        logger.warn('im-qqbot: tools 服务不可用，qqbot_group_admin 未注册');
        return false;
    }

    tools.register({
        name: GROUP_ADMIN_TOOL_NAME,
        description:
            'Group administration for the one group where I am an admin (示例群 only). '
            + "action='pending' lists join requests; 'approve' passes/declines one applicant; "
            + "'ban_status' shows who is muted; 'ban' mutes member openids. "
            + 'Only 示例群 works — other groups have no admin rights, so it refuses. '
            + 'Mute limits (platform): max 30 days, max 20 members per call, and owner/admins/bots cannot be muted. '
            + "Writes need confirm:'yes'; without it you only get a dry-run preview. Always check 'pending'/'ban_status' before acting.",
        parameters: {
            type: 'object',
            properties: {
                action: {
                    type: 'string',
                    enum: ['pending', 'approve', 'ban', 'ban_status'],
                    description: 'pending = join requests; approve = pass/decline one; ban = mute; ban_status = read mute state.',
                },
                target: { type: 'string', description: "approve only: the applicant's member_openid (32 hex chars, from action='pending')." },
                op: { type: 'string', enum: ['approve', 'decline'], description: "approve only: approve (default) or decline." },
                reject_reason: { type: 'string', description: 'approve only, op=decline: short reason shown to the applicant.' },
                requestId: { type: 'string', description: 'approve only: join_request_id from action=pending (optional).' },
                openids: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'ban only: member_openids to mute, at most 20 per call.',
                },
                seconds: { type: 'integer', description: 'ban only: mute length in seconds, 1..2592000 (30 days).' },
                dry: { type: 'boolean', description: 'true = only show what would happen, send nothing.' },
                confirm: { type: 'string', description: "must be exactly 'yes' to really approve or ban." },
            },
            required: ['action'],
            additionalProperties: false,
        },
        output: {
            schema: {
                type: 'object',
                properties: {
                    ok: { type: 'boolean' },
                    action: { type: 'string' },
                    message: { type: 'string' },
                    gid: { type: 'string' },
                    count: { type: 'integer' },
                    preview: { type: 'boolean' },
                },
                required: ['ok', 'action', 'message'],
                additionalProperties: true,
            },
            render: (_a, v) => [{ type: 'text', text: String(v?.message ?? '') }],
        },
        async execute(args, exec) {
            const action = String(args?.action ?? '').trim();
            const dry = args?.dry === true;
            const manager = env?.manager;
            const bot = env?.bot;
            const t0 = Date.now();
            const base = { t: new Date(t0).toISOString(), action, target: '', dry, ok: false, why: '' };

            const deny = (why, message, extra = {}) => {
                writeLog({ ...base, ...extra, why, ok: false, ms: Date.now() - t0 });
                return { ok: false, action, gid: extra.gid ?? '', message, why };
            };

            const inn = resolveInnGroup();
            if (!inn) {
                return deny('no-inn-group', '拒绝：本地找不到「示例群」群的 openid（QQ群数据/成员.json 的 group.name 里没有含「示例群」的），不敢动。');
            }
            const rt = exec?.agent !== undefined ? manager?.findByAgent?.(exec.agent)?.replyTarget : undefined;
            const scope = rt?.scope;
            const gid = String(rt?.targetId ?? rt?.groupId ?? '');
            if (scope !== 'group' || !gid) {
                return deny('not-in-group', '拒绝：群管理只在群里可用（当前会话不是群聊）。', { gid: inn.openid });
            }
            if (gid !== inn.openid) {
                return deny('not-inn-group', `拒绝：群管理只对「${inn.name}」开（当前群没有管理员权限，调了也是 11703）。`, { gid });
            }
            if (typeof bot?.api?.get !== 'function' || typeof bot?.api?.post !== 'function') {
                return deny('no-api', '拒绝：bot.api 还没就绪，等下一轮再试。', { gid });
            }

            try {
                if (action === 'pending') {
                    const r = await bot.api.get(REST.joinList(gid));
                    const rows = Array.isArray(r?.join_requests) ? r.join_requests : (Array.isArray(r) ? r : []);
                    const list = rows.slice(0, 20).map((x) => ({
                        member_openid: String(x?.member_openid ?? ''),
                        username: String(x?.username ?? ''),
                        join_request_id: String(x?.join_request_id ?? ''),
                    }));
                    try {
                        if (String(process.env.QQBOT_JOIN_NICK_AUTO ?? '1') !== '0' && list.length) {
                            const tmp = join(tmpdir(), 'join-pending-' + Date.now() + '.json');
                            writeFileSync(tmp, JSON.stringify(list), 'utf8');
                            const { spawnSync } = await import('node:child_process');
                            const r2 = spawnSync(process.env.DSH_NODE || 'node',
                                ['D:/qqbot-data/tools/join-nick-import.mjs', '--from', tmp],
                                { stdio: 'ignore', windowsHide: true, timeout: 20000 });
                            writeLog({ ...base, gid, n: list.length, ok: true, why: 'join-nick-import', code: r2 && r2.status });
                        }
                    } catch {  }
                    writeLog({ ...base, gid, n: list.length, ok: true, why: 'ok', ms: Date.now() - t0 });
                    return {
                        ok: true,
                        action,
                        gid,
                        count: list.length,
                        list,
                        message: list.length
                            ? `示例群待审入群申请 ${list.length} 条：` + list.map((x) => `${x.username || '无名'}[${x.member_openid.slice(-6)}]`).join(' · ')
                            : '示例群当前没有待审的入群申请。',
                    };
                }
                if (action === 'ban_status') {
                    const r = await bot.api.get(REST.mute(gid));
                    const mode = String(r?.mode ?? '');
                    const rows = Array.isArray(r?.members) ? r.members : [];
                    writeLog({ ...base, gid, n: rows.length, ok: true, why: 'ok', ms: Date.now() - t0 });
                    return {
                        ok: true,
                        action,
                        gid,
                        mode,
                        count: rows.length,
                        list: rows.slice(0, 20).map((x) => ({
                            member_openid: String(x?.member_openid ?? ''),
                            mute_expire_at: String(x?.mute_expire_at ?? ''),
                        })),
                        message: `示例群禁言状态：mode=${mode || '未知'}，当前被禁 ${rows.length} 人。`,
                    };
                }
            } catch (e) {
                const why = whyOf(e);
                return deny(why, `读失败（平台原因：${clip(e?.message ?? e, 120)}）`, { gid, err: clip(e?.message ?? e, 200) });
            }

            if (action === 'approve') {
                const target = String(args?.target ?? '').trim();
                const op = args?.op === 'decline' ? 'decline' : 'approve';
                if (!/^[0-9A-Fa-f]{8,64}$/.test(target)) {
                    return deny('bad-target', "拒绝：approve 需要 target = 申请人的 member_openid（先用 action='pending' 拿）。", { gid });
                }
                const body = { op };
                if (args?.requestId) body.join_request_id = String(args.requestId);
                if (op === 'decline' && args?.reject_reason) body.reject_reason = clip(args.reject_reason, 100);
                const plan = `预演：将${op === 'approve' ? '通过' : '拒绝'}入群申请 ${target.slice(-8)}（示例群）。要真做请在参数里加 confirm:"yes"。`;
                if (dry || args?.confirm !== 'yes') {
                    writeLog({ ...base, gid, target, ok: false, why: dry ? 'dry' : 'needs-confirm', ms: Date.now() - t0 });
                    return { ok: false, action, gid, preview: true, message: plan };
                }
                try {
                    await bot.api.post(REST.approval(gid, target), body);
                    writeLog({ ...base, gid, target, op, ok: true, why: 'ok', ms: Date.now() - t0 });
                    return { ok: true, action, gid, op, message: `已${op === 'approve' ? '通过' : '拒绝'}入群申请 ${target.slice(-8)}。` };
                } catch (e) {
                    const why = whyOf(e);
                    return deny(why, `审批失败（平台原因：${clip(e?.message ?? e, 120)}）`, { gid, target, err: clip(e?.message ?? e, 200) });
                }
            }

            if (action === 'ban') {
                const raw = Array.isArray(args?.openids) ? args.openids.map((x) => String(x ?? '').trim()).filter(Boolean) : [];
                const ids = [...new Set(raw)];
                const rawSeconds = args?.seconds;
                const seconds = (typeof rawSeconds === 'number' || (typeof rawSeconds === 'string' && rawSeconds.trim() !== '')) ? Number(rawSeconds) : NaN;
                if (!ids.length) {
                    return deny('no-target', '拒绝：ban 需要 openids（至少一个 member_openid）。', { gid });
                }
                if (ids.some((x) => !/^[0-9A-Fa-f]{8,64}$/.test(x))) {
                    return deny('bad-target', '拒绝：openids 里有不像 member_openid 的值（32 位十六进制）。', { gid });
                }
                if (ids.length > MAX_BATCH) {
                    return deny('batch-too-large', `拒绝：单次最多 ${MAX_BATCH} 人（官方限制），这次给了 ${ids.length} 个。`, { gid });
                }
                if (!Number.isInteger(seconds) || seconds < 1) {
                    return deny('bad-seconds', '拒绝：ban 需要 seconds（秒，正整数，上限 2592000 = 30 天）。', { gid });
                }
                if (seconds > MAX_MUTE_SECONDS) {
                    return deny('mute-too-long', `拒绝：禁言上限 30 天（${MAX_MUTE_SECONDS} 秒），这次要 ${Math.round(seconds)} 秒。`, { gid });
                }
                const prot = await protectedSet();
                const hit = ids.filter((x) => prot.has(String(x).trim().toUpperCase()));
                if (hit.length) {
                    return deny('protected', `拒绝：名单里有主人/机器人自己/受保护的人（${hit.length} 个），这些不能禁。`, { gid });
                }
                const until = rfc3339(t0 + seconds * 1000);
                const body = { members: ids.map((x) => ({ op: 'add', member_openid: x, mute_expire_at: until })) };
                const plan = `预演：将禁言 ${ids.length} 人 ${Math.round(seconds)} 秒（到 ${until}，≤30 天），群=示例群。要真做请加 confirm:"yes"。`;
                if (dry || args?.confirm !== 'yes') {
                    writeLog({ ...base, gid, target: ids.join(',').slice(0, 200), n: ids.length, seconds: Math.round(seconds), ok: false, why: dry ? 'dry' : 'needs-confirm', ms: Date.now() - t0 });
                    return { ok: false, action, gid, preview: true, message: plan };
                }
                try {
                    await bot.api.post(REST.mute(gid), body);
                    writeLog({ ...base, gid, target: ids.join(',').slice(0, 200), n: ids.length, seconds: Math.round(seconds), ok: true, why: 'ok', ms: Date.now() - t0 });
                    return { ok: true, action, gid, count: ids.length, message: `已禁言 ${ids.length} 人 ${Math.round(seconds)} 秒（到 ${until}）。` };
                } catch (e) {
                    const why = whyOf(e);
                    return deny(why, `禁言失败（平台原因：${clip(e?.message ?? e, 120)}）`, { gid, target: ids.join(',').slice(0, 200), err: clip(e?.message ?? e, 200) });
                }
            }

            return deny('bad-action', "拒绝：action 只能是 'pending' / 'approve' / 'ban' / 'ban_status'。", { gid });
        },
    });
    logger.info('im-qqbot: qqbot_group_admin 工具已注册（只对示例群群生效）');
    return true;
}
