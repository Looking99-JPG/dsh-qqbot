const FWD_PASSTHROUGH = 0;             
const FWD_MAX_CHARS = Infinity;        
const FWD_TEXT_MAX = Infinity;         
const FWD_MAX_MSGS = Infinity;         
const FWD_MEDIA_URLS = Infinity;       
const FWD_TAIL = '（记录里的图片/视频 URL 可直接给 qqbot_describe_image 或 qqbot_send_file 用；rkey 有时效，过期就让人重发原图）';
const FWD_HEAD_RESERVE = 0;            

export function clipSafe(s, max, fromEnd = false) {
    const t = String(s ?? '');
    const n = Math.max(0, Number(max) || 0);
    if (t.length <= n) return t;
    if (fromEnd) {
        let start = t.length - n;
        const c = t.charCodeAt(start);
        if (c >= 0xdc00 && c <= 0xdfff) start += 1;   
        return t.slice(start);
    }
    let end = n;
    const c = t.charCodeAt(end - 1);
    if (c >= 0xd800 && c <= 0xdbff) end -= 1;   
    return t.slice(0, Math.max(0, end));
}

export function forwardNestedOnly(raw) {
    const t = String(raw ?? '');
    if (!t.includes('的聊天记录')) return false;
    const parts = t.split(/===\s*消息\s*\d+\s*===/).slice(1);
    if (parts.length === 0) return false;
    return parts.every((p) => {
        const s = String(p).trim();
        return s.length > 0 && s.length <= 16
            && !/类型\s*[:：]|URL|文件名|\[发送者\]|\[消息内容\]/.test(s);
    });
}

export function forwardDigest(raw) {
    const t = String(raw ?? '');
    if (t.length <= FWD_PASSTHROUGH) return '';
    if (!t.includes('的聊天记录')) return '';
    if (!/===\s*消息\s*\d+\s*===/.test(t)) return '';
    const head = (t.match(/[\[［]([^\]］\n]{0,40}?的聊天记录)[\]］]/) ?? [])[1] ?? '聊天记录';
    const chunks = t.split(/===\s*消息\s*(\d+)\s*===/);
    const one = (no, body, budget) => {
        const parts = [];
        const sender = (body.match(/\[发送者\]\s*([^\[]{1,24}?)(?=\s*(?:\[|类型\s*[:：]|文件名\s*[:：]|尺寸|大小|URL|===|$))/) ?? [])[1];
        if (sender) parts.push('发送者:' + sender.trim());
        const segs = String(body ?? '').split(/类型\s*[:：]\s*/);
        const contentPart = (segs.shift() ?? '').replace(/\[发送者\][\s\S]*$/, ' ');
        for (const seg of segs) {
            const type = (seg.match(/^(图片|视频|文件|语音|表情|链接|卡片)/) ?? [])[1] ?? '媒体';
            const fn = (seg.match(/文件名\s*[:：]\s*([^\s]+)/) ?? [])[1] ?? '';
            const url = (seg.match(/URL\s*[:：]\s*(https?:\/\/\S+)/) ?? [])[1] ?? '';
            let desc = '[' + type + ']';
            if (fn) desc += ' 文件名:' + fn;
            if (url) {
                if (budget.urls > 0) { desc += ' URL:' + url; budget.urls -= 1; }
                else desc += '（URL 略）';
            }
            parts.push(desc);
        }
        const text = contentPart
            .replace(/<attachmentType=[^>]*>/g, ' ')
            .replace(/\[发送者\]/g, ' ')
            .replace(/\[消息内容\]/g, ' ')
            .replace(/===/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        if (text) parts.push(text.length > FWD_TEXT_MAX ? clipSafe(text, FWD_TEXT_MAX) + '…' : text);
        if (!parts.length) return '';
        return `=== 消息 ${no} === ` + parts.join(' · ');
    };
    const budget = { urls: FWD_MEDIA_URLS };
    const lines = [];
    let total = 0;
    for (let i = 1; i < chunks.length; i += 2) {
        if (lines.length >= FWD_MAX_MSGS) break;
        const line = one(chunks[i], chunks[i + 1] ?? '', budget);
        if (!line) continue;
        if (total + line.length + 1 > FWD_MAX_CHARS - FWD_TAIL.length - FWD_HEAD_RESERVE) break;
        lines.push(line);
        total += line.length + 1;
    }
    if (!lines.length) return '';   
    const mediaCount = lines.reduce((n, l) => n + (l.match(/\[(?:图片|视频|文件|语音|表情|链接|卡片)\]/g) ?? []).length, 0);
    const urlSkipped = lines.reduce((n, l) => n + (l.match(/（URL 略）/g) ?? []).length, 0);
    const header = `[转发记录摘要] ${head} · 共 ${(chunks.length - 1) / 2} 条` +
        ` · 媒体 ${mediaCount} 个（URL 省略 ${urlSkipped} 个）` +
        `（原文 ${t.length} 字 → 摘要 ${total} 字）`;
    const out = [header, ...lines, FWD_TAIL].join('\n');
    if (out.length >= t.length - 50) return '';
    return out;
}
