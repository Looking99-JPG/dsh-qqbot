import { readFileSync } from 'node:fs';
let mods = null;
let triedAt = 0;
const POLICY_RETRY_MS = 30_000; 
async function loadPolicy() {
    if (mods) return mods;
    const now = Date.now();
    if (triedAt && now - triedAt < POLICY_RETRY_MS) return null;
    triedAt = now;
    try {
        const ta = await import('@local/dsh-knowledge-policy-host/tool-adapters');
        const ad = await import('@local/dsh-knowledge-policy-host/adapters');
        if (ta?.filterToolResult && ad?.buildTicket) mods = { ta, ad };
    } catch { mods = null; }
    return mods;
}


const GROUP_MAP_TTL_MS = 60_000;
let groupMap = null;
let groupMapKey = '';
let groupMapAt = 0;
function groupMapPath() {
    return process.env.QQBOT_GROUP_QQ_MAP || 'D:/qqbot-data/runtime/qqbot-groupinfo-20261215/sync/group-qq-map.json';
}
function groupQqOf(openid) {
    const p = groupMapPath();
    const id = String(openid ?? '').trim().toUpperCase();
    if (!id) return '';
    const now = Date.now();
    try {
        if (!groupMap || groupMapKey !== p || now - groupMapAt >= GROUP_MAP_TTL_MS) {
            const j = JSON.parse(readFileSync(p, 'utf8'));
            const rawMap = j && typeof j.map === 'object' && j.map ? j.map : {};
            const norm = {};
            for (const [k, v] of Object.entries(rawMap)) {
                const kk = String(k ?? '').trim().toUpperCase();
                const vv = String(v ?? '').trim();
                if (kk && vv) norm[kk] = vv;
            }
            groupMap = norm;
            groupMapKey = p;
            groupMapAt = now;
        }
        return String(groupMap[id] ?? '');
    } catch {
        if (groupMap && groupMapKey === p) return String(groupMap[id] ?? '');
        return '';
    }
}
export function _resetGroupQqCache() { groupMap = null; groupMapKey = ''; groupMapAt = 0; }

function recordOf(exec, env) {
    try {
        const mgr = env && env.manager;
        if (!exec || exec.agent === undefined || !mgr || typeof mgr.findByAgent !== 'function') return null;
        return mgr.findByAgent(exec.agent) || null;
    } catch { return null; }
}

export async function applyToolPolicy({ toolName = '', raw = null, exec = null, env = {}, logger = null, purpose = null } = {}) {
    if (String(process.env.QQBOT_KNOWLEDGE_POLICY ?? '1') === '0') return raw;
    const effPurpose = purpose || (toolName === 'qqbot_group_info' ? 'admin' : 'explicit_lookup');
    let m = null;
    const auditCtx = { tool: toolName || 'unknown', ticket: { role: '', scope: '', purpose: effPurpose }, decisions: [], kept: 0, denied: 0 };
    const audit = (extra) => {
        try { const fn = m?.ta?.auditPolicyCall; if (typeof fn === 'function') fn({ ...auditCtx, ...extra }); } catch {  }
    };
    try {
        m = await loadPolicy();
        if (!m?.ta?.filterToolResult || !m?.ad?.buildTicket) { audit({ outcome: { decision: 'fail-open', rule: 'policy-unavailable' } }); return raw; }
        const rec = recordOf(exec, env);
        const rt = rec?.replyTarget;
        const scope = rec?.scope ?? rt?.scope;
        const peerId = rec?.peerId ?? rt?.targetId ?? rt?.groupId;
        if (scope) auditCtx.ticket.scope = String(scope);
        if (!scope || !peerId) { audit({ outcome: { decision: 'fail-open', rule: 'no-session-context' } }); return raw; }
        let senderId = '';
        try {
            const port = await import('../transport/inbound-session-record.mjs');
            senderId = String(port.lastSenderIdOf?.(rec) ?? '');
        } catch {  }
        if (!senderId) { try { senderId = String(rec?.__lastSenderId ?? ''); } catch {  } }
        let master = '';
        try {
            const p = await import('../features/proactive.js');
            master = String(p.masterOpenid?.() ?? '');
        } catch {  }
        if (!master) { try { master = String(process.env.QQBOT_OWNER_OPENID ?? ''); } catch {  } }
        const ticket = m.ad.buildTicket({
            scope, peerId, senderId, masterOpenid: master,
            purpose: effPurpose,
        });
        if (ticket.channel === 'group') { const qq = groupQqOf(peerId); if (qq) ticket.groupQq = qq; }
        auditCtx.ticket = { role: ticket.role, scope: ticket.scope, purpose: ticket.purpose, channel: ticket.channel };
        const out = m.ta.filterToolResult(toolName, raw, ticket);
        const kept = Array.isArray(out?.results) ? out.results.length : 0;
        const denied = Array.isArray(out?.denied) ? out.denied.length : 0;
        audit({ decisions: Array.isArray(out?.decisions) ? out.decisions : [], kept, denied });
        try { logger?.info?.(`[knowledge-policy] tool=${toolName} kept=${kept} denied=${denied} role=${ticket.role} scope=${ticket.scope}`); } catch {  }
        return out;
    } catch (e) {
        try { logger?.warn?.(`[knowledge-policy] tool=${toolName} fail-open: ${e instanceof Error ? e.message : String(e)}`); } catch {  }
        audit({ outcome: { decision: 'fail-open', rule: 'policy-exception', detail: String((e && (e.code || e.name)) || 'Error').slice(0, 40) } });
        return raw;
    }
}
