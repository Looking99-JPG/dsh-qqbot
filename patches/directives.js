import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const HOME = process.env.QQBOT_HOME_DIR || 'D:/qqbot-data/QQ群数据/鲸鱼娘的家';
const FILE = process.env.QQBOT_DIRECTIVES_FILE || join(HOME, '自述', '规矩.md');
const MAX_LINES = 6;
const MAX_LEN = 50;

export function loadDirectives(file = FILE) {
    if (!existsSync(file)) return [];
    const out = [];
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = /^-\s*\[(\d{4}-\d{2}-\d{2})\]\s*(.+)$/.exec(line.trim());
        if (m) out.push({ date: m[1], text: m[2].slice(0, MAX_LEN) });
    }
    return out;
}

const RE_ASK_RULES = /你怎么忘了|忘了什么|你忘了|你是不是忘|规矩|规则|我说过|你记得|上次说|你不是说/;
export function wantsDirectives(text) {
    return RE_ASK_RULES.test(String(text ?? ''));
}

export function directivesLine() {
    if (String(process.env.QQBOT_DIRECTIVES ?? '1').trim() === '0') return '';
    const rows = loadDirectives().slice(-MAX_LINES);
    if (!rows.length) return '';
    return '〔主人定的规矩〕（问「你怎么忘了」就先按这本账答，别编）\n'
        + rows.map((r) => `- ${r.text}（${r.date}）`).join('\n') + '\n';
}
