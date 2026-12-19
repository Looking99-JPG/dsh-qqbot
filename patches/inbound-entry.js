import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';

const MAX_LINE = 2000;
const HEAD_CHARS = 120;
const MAX_BYTES_DEFAULT = 4 * 1024 * 1024;
const CHECK_EVERY = 200;
let writes = 0;

export function entryMaxBytes() {
  const v = Number(process.env.QQBOT_INBOUND_ENTRY_MAX_BYTES);
  return Number.isFinite(v) && v > 0 ? v : MAX_BYTES_DEFAULT;
}

export function rotateEntryIfNeeded(file = entryFile(), opts = {}) {
  writes += 1;
  if (!opts.force && writes !== 1 && writes % CHECK_EVERY !== 0) return false;
  try {
    if (!existsSync(file)) return false;
    if (statSync(file).size <= entryMaxBytes()) return false;
    const old = file + '.1';
    try { if (existsSync(old)) unlinkSync(old); } catch {  }
    renameSync(file, old);
    return true;
  } catch {
    return false; 
  }
}

export function _resetEntryRotateForTests() {
  writes = 0;
}

export function entryFile() {
  return process.env.QQBOT_INBOUND_ENTRY_FILE
    || join(homedir(), '.dsh-qqbot', 'inbound-entry.jsonl');
}

export function entryEnabled() {
  return String(process.env.QQBOT_INBOUND_ENTRY ?? '1') !== '0';
}

export function buildEntry(ctx, traceId, now = Date.now()) {
  const m = ctx?.message ?? {};
  const raw = m.rawEventType ?? m.raw?.t ?? '';
  const atts = Array.isArray(m.attachments) ? m.attachments : [];
  const attTypes = atts.map((a) => String(a?.content_type ?? a?.contentType ?? '?')).slice(0, 6);
  const content = String(m.content ?? '');
  const mentions = Array.isArray(m.mentions) ? m.mentions : [];
  const atByEvent = raw === 'GROUP_AT_MESSAGE_CREATE';
  const atByMention = mentions.some((x) => x?.is_you === true);
  return {
    t: now,
    id: traceId,
    k: m.kind ?? '',                       
    peer: m.groupOpenid ?? m.channelId ?? m.senderId ?? '',
    sid: m.senderId ?? '',
    nick: String(m.senderName ?? '').slice(0, 24),
    raw,                                   
    at: atByEvent || atByMention,          
    cLen: content.length,
    head: content.slice(0, HEAD_CHARS),
    attN: atts.length,
    attT: attTypes.join(','),
    msgId: String(m.messageId ?? '').slice(0, 40),
    elN: Array.isArray(m.msgElements) ? m.msgElements.length : 0,
  };
}

export function entryLogger(logger) {
  const log = logger || console;
  const on = entryEnabled();
  if (!on) { try { log.info?.('inbound-entry: 已关闭（QQBOT_INBOUND_ENTRY=0）'); } catch {} }
  const file = entryFile();
  let dirReady = false;

  return async function inboundEntry(ctx, next) {
    if (on) {
      try {
        if (!dirReady) { try { mkdirSync(dirname(file), { recursive: true }); } catch {} dirReady = true; }
        const traceId = randomBytes(4).toString('hex');
        try { if (ctx?.state) ctx.state.entryTraceId = traceId; } catch {}
        let line = JSON.stringify(buildEntry(ctx, traceId));
        if (line.length > MAX_LINE) line = line.slice(0, MAX_LINE - 20) + '…"}';
        rotateEntryIfNeeded(file); 
        appendFileSync(file, line + '\n', 'utf8');
      } catch (e) {
        try { log.warn?.('inbound-entry 写失败：' + String(e?.message || e).slice(0, 120)); } catch {}
      }
    }
    return next();
  };
}
