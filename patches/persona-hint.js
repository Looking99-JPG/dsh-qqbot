import { forPersona, upgradeAt } from './affect-lexicon.js';
import { quipsFor } from './quip.js';

let personaIdx = 0;
let careIdx = 0;

const SIGNALS = [
    { id: 'qingxu', re: /(好累|累死|撑不住|想哭|难受|崩溃|破防|心态炸|不想活|我不活了|活不下去|emo了|emo中|道心破碎|我啥都没羡慕|场次比我都|我打了.{0,6}才|打.{0,12}才[加涨])/i },
    { id: 'taigang', re: /(不兑|哪里来的|你确定|谁说的|有吗|真的假的|不可能吧|哪来的)/ },
];

function enabled() {
    return String(process.env.QQBOT_PERSONA ?? '').trim() !== '0';
}

export function personaHint(text) {
    if (!enabled()) return '';
    const t = String(text ?? '');
    if (!t.trim()) return '';
    for (const s of SIGNALS) {
        if (!s.re.test(t)) continue;
        try {
            const p = forPersona(s.id);
            if (!p || !p.line) continue;
            let up = '';
            try {
                const u = s.id === 'qingxu' ? upgradeAt('care', careIdx++) : upgradeAt('persona', personaIdx++);
                if (u) up = ` 这次要更准——${u.name}：${u.line}`;
            } catch { up = ''; }
            let tail = '';
            if (s.id === 'qingxu') {
                const list = quipsFor('接情绪', { n: 2 });
                if (list.length) tail = ' 以前这么回过：' + list.map((x) => `「${x}」`).join('');
            }
            return `〔识人〕${p.line}${up}${tail}\n`;
        } catch {  }
    }
    return '';
}
