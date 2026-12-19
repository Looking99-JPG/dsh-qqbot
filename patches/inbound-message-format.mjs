import { LINES } from './persona.js';

export function isEmptyMessage(userContent, attachments, isGroup, wasMentioned) {
    if (userContent)
        return false;
    if (attachments && attachments.length > 0)
        return false;
    if (isGroup && wasMentioned)
        return false;
    return true;
}

export function buildQuotePart(quote) {
    if (!quote?.text && !quote?.entry?.content)
        return '';
    const quoteText = quote.text || quote.entry?.content || 'Original content unavailable';
    return `[Quoted message begins]\n${quoteText}\n[Quoted message ends]\n[Current message]\n`;
}

export function buildUserMessage(userContent, quotePart, senderId, senderName, isGroup, wasMentioned, isOwnerNow = false) {
    if (!isGroup) {
        return `${quotePart}${userContent}`;
    }
    const mentionTag = wasMentioned ? ' (@you)' : (isGroup ? LINES.notMentionedTag : '');
    const displayName = String(senderName ?? shortSenderId(senderId))
        .replace(/[\r\n\u2028\u2029]/g, ' ')
        .replace(/[\[\]〔〕｜]/g, ' ')
        .trim()
        .slice(0, 24) || shortSenderId(senderId);
    const senderTag = `[${displayName} (${senderId})]` + (isOwnerNow ? ' 〔系统·主人〕' : ' 〔系统·非主人〕');
    return `${quotePart}${senderTag} ${userContent}${mentionTag}`;
}

export function renderMediaLine(kind, filename, localPath, url, size) {
    switch (kind) {
        case 'image':
            if (localPath)
                return `Image: ${localPath}`;
            if (/^https?:\/\//i.test(String(url ?? '')))
                return `Image: ${url}（⚠️ 没落到本地。可直接把这条 URL 当 qqbot_describe_image 的 image 入参试一次；再失败就跟人说「图没收到，重发一次」）`;
            return `Image: ${filename ?? 'image'}（⚠️ 下载失败，没有可用本地路径；别拿文件名当路径，直接跟人说图没收到、让重发）`;
        case 'video':
            return localPath
                ? `Video: ${localPath}`
                : `Video: ${filename ?? 'video'} (download failed)`;
        case 'file':
            return localPath
                ? `File: ${localPath}`
                : `File: ${filename ?? 'file'} (${formatFileSize(size ?? 0)})`;
    }
}

export function formatFileSize(bytes) {
    if (bytes < 1024)
        return `${bytes}B`;
    if (bytes < 1024 * 1024)
        return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

const SENDER_SHORT_ID_LEN = 8;
export function shortSenderId(senderId) {
    return senderId.slice(0, SENDER_SHORT_ID_LEN);
}
