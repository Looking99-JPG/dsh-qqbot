export function prepareInboundContent({ baseMsg, mergedText = null, logger = null, captureForwardForensics, forwardDigest, forwardNestedOnly, clipSafe } = {}) {
    let msg = mergedText ? { ...baseMsg, content: String(mergedText) } : baseMsg;
    let isForward = false;
    try {
        if (/聊天记录|合并转发|转发消息|\[转发/.test(String(msg.content ?? ''))) captureForwardForensics(msg, logger);
        const fwd = forwardDigest(msg.content);
        if (fwd) {
            isForward = true;
            logger?.info?.(`[forward] 转发记录 ${String(msg.content).length} 字 → 摘要 ${fwd.length} 字 · ${fwd.split('\n')[0]}`);
            msg = { ...msg, content: fwd };
        }
        else if (forwardNestedOnly(msg.content)) {
            isForward = true;
            logger?.info?.('[forward] 套娃记录（记录里又是记录）⇒ 正文不可得，已加说明');
            captureForwardForensics(msg, logger);
            msg = { ...msg, content: `${msg.content}\n（这条转发里每条本身又都是聊天记录 —— QQ 只给了发送者名字，正文没随消息过来。要内容就让对方截图或直接把字复述一遍，别猜）` };
        }
        else if (String(msg.content ?? '').includes('的聊天记录') && String(msg.content ?? '').length > 12000) {
            isForward = true;
            logger?.info?.(`[forward] 未识别的聊天记录 ${String(msg.content).length} 字 ⇒ 原样放行且不截断`);
        }
    } catch {  }
    try {
        const s = String(msg.content ?? '');
        if (s.length > 12000 && !isForward) {
            const cut = clipSafe(s, 9000) + `\n…（输入超长：${s.length} 字，已截断中间部分）…\n` + clipSafe(s, 2000, true);
            msg = { ...msg, content: cut };
            logger?.warn?.(`[input-cap] 输入 ${s.length} 字 → ${cut.length} 字（阈值 12000）`);
        }
    } catch {  }
    return msg;
}
