import { appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';

export const SDK_HANDLED = [
  'READY', 'RESUMED',
  'C2C_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE', 'GROUP_MESSAGE_CREATE',
  'AT_MESSAGE_CREATE', 'DIRECT_MESSAGE_CREATE', 'INTERACTION_CREATE',
];

export const NOTIFY_EVENTS = [
  'GROUP_ADD_ROBOT',        
  'GROUP_DEL_ROBOT',        
  'GROUP_MSG_REJECT',       
  'GROUP_MSG_RECEIVE',      
  'C2C_MSG_REJECT',         
  'C2C_MSG_RECEIVE',        
  'FRIEND_ADD',             
  'FRIEND_DEL',             
  'MESSAGE_REACTION_ADD',   
  'MESSAGE_REACTION_REMOVE',
];

export const GUILD_EVENTS = [
  'GUILD_CREATE', 'GUILD_UPDATE', 'GUILD_DELETE',
  'GUILD_MEMBER_ADD', 'GUILD_MEMBER_UPDATE', 'GUILD_MEMBER_REMOVE',
  'CHANNEL_CREATE', 'CHANNEL_UPDATE', 'CHANNEL_DELETE',
];

export const GROUP_INFO_EVENTS = [
  'GROUP_BOT_PROACTIVE_MSG_CHANGE',   
  'GROUP_BOT_RECV_SCOPE_CHANGE',      
  'GROUP_MEMBER_ROLE_CHANGE',         
  'GROUP_BOT_PERMISSION_CHANGE',      
];

export const KEEP_EVENTS = [...NOTIFY_EVENTS, ...GUILD_EVENTS, ...GROUP_INFO_EVENTS];

const MAX_LINE = 4000;
const UNKNOWN_CAP = 50; 

export function eventsFile() {
  return process.env.QQBOT_PLATFORM_EVENTS_FILE
    || join(homedir(), '.dsh-qqbot', 'platform-events.jsonl');
}

export function eventsEnabled() {
  return String(process.env.QQBOT_PLATFORM_EVENTS ?? '1') !== '0';
}

export function buildEventLine(eventType, data, extra = {}, now = Date.now()) {
  let payload = '';
  try { payload = JSON.stringify(data ?? null); } catch { payload = String(data); }
  const base = { t: new Date(now).toISOString(), ev: eventType, ...extra };
  let line = JSON.stringify({ ...base, d: payload });
  if (line.length > MAX_LINE) {
    line = JSON.stringify({
      ...base,
      d: payload.slice(0, MAX_LINE - 260),
      trunc: true,
      origLen: line.length,
    });
  }
  return line;
}

export function startPlatformEvents(bot, logger) {
  const log = logger || console;
  try {
    if (!eventsEnabled()) { log.info?.('platform-events: 已关闭（QQBOT_PLATFORM_EVENTS=0）'); return false; }
    if (!bot || typeof bot.on !== 'function') { log.warn?.('platform-events: 无 bot 实例，跳过'); return false; }
    if (bot.__platformEventsHooked) return true; 
    bot.__platformEventsHooked = true;

    const known = new Set(KEEP_EVENTS);
    const skip = new Set(SDK_HANDLED);
    const seenUnknown = new Set();
    let unknownCount = 0;
    const file = eventsFile();
    try { mkdirSync(dirname(file), { recursive: true }); } catch {  }

    bot.on('rawEvent', (rCtx) => {
      try {
        const ev = rCtx?.eventType;
        if (!ev) return;
        if (skip.has(ev)) return;            

        const write = (extra) => {
          appendFileSync(file, buildEventLine(ev, rCtx?.data, extra) + '\n', 'utf8');
        };

        if (known.has(ev)) { write({}); return; }

        if (unknownCount >= UNKNOWN_CAP) return;
        const first = !seenUnknown.has(ev);
        if (!first) unknownCount += 1;
        seenUnknown.add(ev);
        write({ unknown: true, firstSeen: first });
        if (first) log.info?.(`platform-events: 发现未登记事件 ${ev}（已落盘，建议补进 KEEP_EVENTS）`);
      } catch (e) {
        try { log.warn?.('platform-events 写失败：' + String(e?.message || e).slice(0, 120)); } catch {}
      }
    });

    log.info?.(`platform-events: rawEvent 已挂（登记 ${KEEP_EVENTS.length} 类 · 排除 ${SDK_HANDLED.length} 类 SDK 内部事件 · 未知事件封顶 ${UNKNOWN_CAP} 行）`);
    return true;
  } catch (e) {
    try { log.warn?.('platform-events 启动失败：' + String(e?.message || e).slice(0, 120)); } catch {}
    return false;
  }
}
