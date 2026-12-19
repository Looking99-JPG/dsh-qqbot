export function applyC2cIdentity({ agentBody = '', scope = '', senderId = '', masterOpenid, ownerCardLine, profileLine, env = process.env } = {}) {
    let out = String(agentBody ?? '');
    try {
        if (scope === 'c2c' && senderId && senderId === masterOpenid?.()) {
            const oc = ownerCardLine?.();
            if (oc) out = oc + out;
        } else if (scope === 'c2c' && senderId) {
            try {
                if (String(env?.QQBOT_C2C_MARK ?? '1') !== '0') {
                    const tail = String(senderId).slice(-8);
                    let who = '';
                    try {
                        const pl = profileLine?.(senderId, { maxChars: 120 });
                        who = String(pl || '').replace(/\s+/g, ' ').trim().slice(0, 60);
                    } catch { who = ''; }
                    const mark = who
                        ? `〔私聊·对面是已登记的群友（openid尾${tail}）〕${who}\n`
                        : `〔私聊·对面是陌生人（openid尾${tail}，未建档）〕别当成熟人，也别自称认识他\n`;
                    out = mark + out;
                }
            } catch {  }
        }
    } catch {  }
    return out;
}
