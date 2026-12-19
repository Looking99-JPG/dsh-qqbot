export function createProfileContext(deps) {
    const {
        onceFor, profileLine, anchorLine, noteCalledBy, profileLinesForText, peerNoteLine, promiseLine,
        appendFileSync, env = process.env, nowIso = () => new Date().toISOString(),
    } = deps;
    function profileFor(senderId, peerId = '') {
        const id = String(senderId ?? '');
        if (!id) return '';
        return onceFor(`${String(peerId ?? '')}|profile|${id}`, () => profileLine(id, { gid: peerId }));
    }
    function collect({ msg, peerId, logger }) {
        try { noteCalledBy(msg.senderId, String(msg.text ?? msg.content ?? '')); } catch {  }
        const anchor = anchorLine(msg.senderId, { gid: peerId });
        try {
            appendFileSync(env.QQBOT_INJECTION_LOG || 'D:/qqbot-data/QQ群数据/injection-log.jsonl', JSON.stringify({
                t: nowIso(), type: 'anchor', peerId: String(peerId ?? ''),
                chars: [...String(anchor ?? '')].length, hasCalledBy: /他叫我/.test(String(anchor ?? '')),
            }) + '\n');
        } catch {  }
        const profile = [anchor, profileFor(msg.senderId, peerId),
            ...profileLinesForText(String(msg.text ?? msg.content ?? ''), { gid: peerId, excludeId: msg.senderId, max: 2 })
        ].filter(Boolean).join('');
        let peerNote = '';
        try {
            peerNote = peerNoteLine({ senderId: msg.senderId, nick: msg.senderName });
            if (peerNote) logger.info('[peer-note] 她自己记的已注入');
        } catch { peerNote = ''; }
        let promiseNote = '';
        try {
            promiseNote = promiseLine({ senderId: msg.senderId, text: msg.content });
            if (promiseNote) logger.info('[promise] 账本命中，已注入');
        } catch { promiseNote = ''; }
        return { anchor, profile, peerNote, promiseNote };
    }
    return { profileFor, collect };
}
