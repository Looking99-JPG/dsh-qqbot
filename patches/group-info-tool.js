import { applyToolPolicy } from './knowledge-gate.mjs';
import {
  probeGroupInfo,
  probeBotState,
  listAnnounces,
  formatAdminPermissions,
  maskId,
  ADMIN_PERMISSION_KEYS,
} from './group-info-probe.js';

export const GROUP_INFO_TOOL_NAME = 'qqbot_group_info';
const ACTIONS = ['info', 'state', 'announces'];

const envOn = () => {
  const raw = String(process.env.QQBOT_GROUP_INFO ?? '1').trim().toLowerCase();
  return !['0', 'off', 'false', 'no'].includes(raw);
};

const fail = (action, gid, r) => ({
  ok: false,
  action,
  gid,
  why: r.why || 'platform-error',
  code: r.code == null ? null : r.code,
  httpStatus: r.httpStatus == null ? null : r.httpStatus,
  message: r.message || '读取失败（原因未识别）',
});

export function registerGroupInfoTool(ctx, logger, env = {}) {
  if (!envOn()) {
    logger && logger.info && logger.info('im-qqbot: qqbot_group_info 未注册（QQBOT_GROUP_INFO=0）');
    return false;
  }
  const tools = ctx && typeof ctx.get === 'function' ? ctx.get('tools') : undefined;
  if (!tools || typeof tools.register !== 'function') {
    logger && logger.warn && logger.warn('im-qqbot: tools 服务不可用，qqbot_group_info 未注册');
    return false;
  }
  tools.register({
    name: GROUP_INFO_TOOL_NAME,
    description:
      'Read-only QQ official group info for the current group. '
      + "action='info' returns group name plus owner_openid / owner_union_openid (new 2026-12-11 fields); "
      + "'state' returns bot member_role and admin_permissions (remove_member / recall_others_message / at_all_members as booleans); "
      + "'announces' lists group announcements (summaries + publish_time) with cursor pagination. "
      + 'Never posts, mutes or changes anything. Platform errors (11703 not admin, 11293 not in group, 429 rate limit) come back as readable ok:false.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ACTIONS,
          description: "info = group name/owner; state = bot role + admin permissions; announces = announcement list.",
        },
        cursor: { type: 'string', description: "announces only: next_cursor from a previous call to continue paging (omit for the first page)." },
        maxPages: { type: 'integer', description: 'announces only: max pages to fetch this call, 1..20 (default 10).' },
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
          gid: { type: 'string' },
          message: { type: 'string' },
          why: { type: 'string' },
        },
        required: ['ok', 'action', 'message'],
        additionalProperties: true,
      },
      render: (_a, v) => [{ type: 'text', text: String((v && v.message) || '') }],
    },
    async execute(args, exec) {
      const action = String((args && args.action) || '').trim();
      const manager = env && env.manager;
      const rt = exec && exec.agent !== undefined && manager && typeof manager.findByAgent === 'function'
        ? manager.findByAgent(exec.agent) && manager.findByAgent(exec.agent).replyTarget
        : undefined;
      const scope = rt && rt.scope;
      const gid = String((rt && (rt.targetId != null ? rt.targetId : rt.groupId)) || '');
      if (scope !== 'group' || !gid) {
        return { ok: false, action, gid: '', why: 'not-in-group', message: '拒绝：群信息只在群里可用（当前会话不是群聊）。' };
      }
      if (!ACTIONS.includes(action)) {
        return { ok: false, action, gid, why: 'bad-action', message: "拒绝：action 只能是 'info' / 'state' / 'announces'。" };
      }
      const api = (env && env.bot && env.bot.api) || (env && env.api) || null;
      if (!api || typeof api.get !== 'function') {
        return { ok: false, action, gid, why: 'no-api', message: '拒绝：bot.api 还没就绪（拿不到 bot.api.get），等下一轮再试。' };
      }

      const finish = async (result) => {
        if (String(process.env.QQBOT_KNOWLEDGE_POLICY ?? '1') === '0') return result;
        let p = null;
        try { p = await applyToolPolicy({ toolName: GROUP_INFO_TOOL_NAME, raw: result, exec, env, logger }); } catch { p = null; }
        if (!p || p === result || typeof p.text !== 'string') {
          return {
            ok: result.ok === true, action: result.action, gid: result.gid, why: 'policy-unavailable',
            message: '群信息暂不可展示：知识策略组件不可用（为避免泄漏管理员/公告信息，本次只读结果未返回）。',
          };
        }
        const decisions = Array.isArray(p.decisions) ? p.decisions : [];
        const restricted = decisions.length === 0 || !p.text
          || decisions.some((d) => d && (d.decision === 'deny' || d.decision === 'hint_only'))
          || (Array.isArray(p.denied) && p.denied.length > 0);
        if (restricted) {
          return {
            ok: result.ok === true, action: result.action, gid: result.gid, why: 'restricted',
            message: p.text || '〔仅提示〕当前身份/场景不能查看该群的管理信息。',
          };
        }
        return { ...result, message: p.text };
      };
      if (action === 'info') {
        const r = await probeGroupInfo(api, gid);
        if (!r.ok) return fail(action, gid, r);
        return await finish({
          ok: true,
          action,
          gid,
          info: r,
          groupId: r.groupId,
          name: r.name,
          owner_openid: r.owner_openid,
          owner_union_openid: r.owner_union_openid,
          message: '群「' + (r.name || '未命名') + '」：群主 openid=' + maskId(r.owner_openid)
            + '，owner_union_openid=' + (r.owner_union_openid ? maskId(r.owner_union_openid) : '未返回/为空')
            + '，群人数=' + (r.member_count == null ? '未知' : r.member_count) + '。',
        });
      }
      if (action === 'state') {
        const r = await probeBotState(api, gid);
        if (!r.ok) return fail(action, gid, r);
        return await finish({
          ok: true,
          action,
          gid,
          state: r,
          member_role: r.member_role,
          admin_permissions: r.admin_permissions,
          admin_permissions_present: r.admin_permissions_present,
          message: '机器人群内角色=' + (r.member_role || '未知') + '；管理员权限：' + formatAdminPermissions(r.admin_permissions)
            + (r.admin_permissions_present ? '' : '（平台未返回 admin_permissions 字段，三项按否）')
            + '；接收消息设置=' + (r.recv_msg_setting || '未知') + '；主动消息=' + (r.allow_proactive_msg === true ? '允许' : (r.allow_proactive_msg === false ? '不允许' : '未知')) + '。',
        });
      }
      const opts = {};
      if (typeof args.cursor === 'string' && args.cursor.trim()) opts.cursor = args.cursor.trim();
      if (args.maxPages !== undefined) {
        const n = Number(args.maxPages);
        if (Number.isFinite(n)) opts.maxPages = Math.max(1, Math.min(20, Math.trunc(n)));
      }
      const r = await listAnnounces(api, gid, opts);
      if (!r.ok) return Object.assign(fail(action, gid, r), { pages: r.pages, count: r.count, announcements: r.announcements || [] });
      const head = r.announcements.slice(0, 5).map((a, i) => (i + 1) + '. [' + (a.publish_time || '时间未知') + ']' + (a.pinned ? '【置顶】' : '') + (a.summary || '（空）'));
      return await finish({
        ok: true,
        action,
        gid,
        count: r.count,
        pages: r.pages,
        truncated: r.truncated,
        next_cursor: r.next_cursor,
        announcements: r.announcements,
        message: r.count
          ? '群公告共取到 ' + r.count + ' 条' + (r.pages > 1 ? '（' + r.pages + ' 页）' : '') + '：' + head.join('；') + (r.count > 5 ? '；……' : '')
          : '这个群当前没有公告（或平台未返回 announces）。',
      });
    },
  });
  logger && logger.info && logger.info('im-qqbot: qqbot_group_info 只读工具已注册（info/state/announces）');
  return true;
}
