const LEAD_INS = [
    '首先[,，]?', '其次[,，]?', '再次[,，]?', '最后[,，]?', '总之[,，]?', '综上所述[,，]?',
    '总的来说[,，]?', '总而言之[,，]?', '值得一提的是[,，]?', '需要注意的是[,，]?',
    '需要指出的是[,，]?', '换句话说[,，]?', '简单来说[,，]?', '具体来说[,，]?',
    '一方面[,，]?', '另一方面[,，]?', '从某种意义上说[,，]?', '总结一下[,，]?',
];
const TAILS = [
    '希望对你有帮助[。！!]?', '希望这能帮到你[。！!]?', '希望能帮到你[。！!]?',
    '如有需要随时告诉我[。！!]?', '有需要随时找我[。！!]?', '还有什么问题随时问[。！!]?',
];
const SERVICE_LEADS = ['好的[,，]?', '当然[,，]?', '没问题[,，]?', '我理解[,，]?', '明白了?[,，]?', '收到[,，]?'];

const toRe = (arr) => new RegExp(`(${arr.join('|')})`, 'g');

export function scrubAiTells(input) {
    const hits = [];
    let t = String(input ?? '');
    if (!t) return { text: t, hits };

    for (const pat of LEAD_INS) {
        const re = new RegExp(`(^|\\n|[。！？!?]\\s*)(${pat})`, 'g');
        t = t.replace(re, (m, head) => { hits.push(m.trim().slice(-6)); return head; });
    }

    for (const pat of SERVICE_LEADS) {
        const re = new RegExp(`^${pat}`);
        if (re.test(t)) {
            const rest = t.replace(re, '');
            if (rest.trim().length >= 2) { hits.push(t.slice(0, 4)); t = rest; }
            break;
        }
    }

    for (const pat of TAILS) {
        const re = new RegExp(pat + '$');
        if (re.test(t.trim())) { hits.push('尾句:' + pat.slice(0, 6)); t = t.trim().replace(re, ''); }
    }

    if (/——/.test(t)) {
        let dashed = 0;
        t = t.split('\n').map((line) => {
            if (!/——/.test(line) || /[「『"“]/.test(line)) return line;
            dashed += 1;
            return line.replace(/——/g, '，');
        }).join('\n');
        if (dashed) hits.push('破折号×' + dashed);
    }

    t = t.replace(/，{2,}/g, '，').replace(/^[，、\s]+/, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    return { text: t, hits };
}
