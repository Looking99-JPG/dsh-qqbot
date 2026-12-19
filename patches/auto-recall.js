import { execFileSync } from 'node:child_process';
import { existsSync, appendFileSync } from 'node:fs';

const TOOL = 'D:/qqbot-data/tools/find-local.mjs';
const WS = 'D:/qqbot-data';
const ASK = /(谁|什么|啥|哪个|哪里|多少|几个|有没有|是不是|怎么|为什么|之前|上次|说过|记得|记录|查一下|找一下|玩什么|配卡|数据|在哪|出什么)/;
const COOL_MS = Number(process.env.QQBOT_AUTO_RECALL_COOL ?? 180000);
const MAX_LINE = 340;
const last = new Map();

export const DROP_RULES = Object.freeze([
    { id: 'ziliang-dir', pattern: /资粮库[\\/]/, why: 'group 禁止注入本机工作面条目：资粮库目录' },
    { id: 'ziliang-id', pattern: /Z-\d{4}/, why: 'group 禁止注入本机工作面条目：资粮库编号' },
    { id: 'handoff', pattern: /当前交接\.md/, why: 'group 禁止注入本机工作面条目：当前交接.md' },
    { id: 'handoff-detail', pattern: /交接详情\.md/, why: 'group 禁止注入本机工作面条目：交接详情.md' },
    { id: 'changelog', pattern: /修改日志\.md/, why: 'group 禁止注入本机工作面条目：修改日志.md' },
    { id: 'changelog-archive', pattern: /归档[\\/]修改日志[\\/]/, why: 'group 禁止注入本机工作面条目：归档/修改日志' },
    { id: 'tools', pattern: /(?:^|[\\/\s])tools[\\/]/i, why: 'group 禁止注入本机工作面条目：tools/' },
    { id: 'framework', pattern: /(?:^|[\\/\s])framework[\\/]/i, why: 'group 禁止注入本机工作面条目：framework/' },
    { id: 'runtime', pattern: /(?:^|[\\/\s])runtime[\\/]/i, why: 'group 禁止注入本机工作面条目：runtime/' },
    { id: 'host-skills', pattern: /(?:^|[\\/\s])\.dsh[\\/]skills[\\/]/i, why: 'group 禁止注入本机工作面条目：.dsh/skills（宿主技能/用户画像）' },
]);

export function gateRecallPick(pick, { scope } = {}) {
    const rows = Array.isArray(pick) ? pick : [];
    if (scope !== 'group') return { kept: rows.slice(), dropped: [] };
    const kept = [];
    const dropped = [];
    for (const r of rows) {
        const hay = `${String(r?.name ?? '')} ${String(r?.path ?? '')}`;
        const rule = DROP_RULES.find((x) => x.pattern.test(hay));
        if (rule) dropped.push({ entry: r, rule });
        else kept.push(r);
    }
    return { kept, dropped };
}

export function autoRecallDropLines({ scope, peerId, dropped, now = new Date() } = {}) {
    const t = (now instanceof Date ? now : new Date(now)).toISOString();
    return (Array.isArray(dropped) ? dropped : []).map(({ entry, rule }) => ({
        t, type: 'auto-recall-drop', scope, peerId,
        why: rule.why, pattern: rule.pattern.source, rule: rule.id,
        name: String(entry?.name ?? '').slice(0, 80),
        path: String(entry?.path ?? '').slice(0, 160),
    }));
}

export function appendInjectionLines(lines, file = process.env.QQBOT_INJECTION_LOG || 'D:/qqbot-data/QQ群数据/injection-log.jsonl') {
    const arr = (Array.isArray(lines) ? lines : [lines]).filter(Boolean);
    if (!arr.length) return 0;
    try {
        appendFileSync(file, arr.map((x) => JSON.stringify(x)).join('\n') + '\n');
        return arr.length;
    } catch { return 0; }
}

export function autoRecallMissLines({ scope, peerId, kws, reason = 'no-hit', now = new Date() } = {}) {
    const t = (now instanceof Date ? now : new Date(now)).toISOString();
    return [{
        t, type: 'auto-recall-miss', scope, peerId, reason,
        kws: (Array.isArray(kws) ? kws : []).slice(0, 9).join(' '),
    }];
}

export function autoRecallEnabled() {
    return String(process.env.QQBOT_AUTO_RECALL ?? '1') !== '0';
}

export function shouldAutoRecall(text) {
    const t = String(text ?? '');
    if (!(t.length >= 4 && ASK.test(t))) return false;
    const STOP = /[，。、；：？！（）()「」【】,.\/\s]|与|和|的|在|这|那|是|有|没|把|被|对|给|从|到|以及|请问|怎么|什么|为什么|哪些|哪个|那个|搞|弄|做|一下|吗|呢|啊|吧/;
    const QUESTION_ONLY = /^(谁|啥|哪里|哪儿|多少|几个|有没有|是不是|能不能|会不会|多久|几点|多久|如何)$/;
    const ent = String(t).split(STOP).map((s) => s.trim()).filter((s) => s.length >= 2 && !QUESTION_ONLY.test(s));
    return ent.length > 0;
}

export async function autoRecallLine({ text, peerId, scope, logger } = {}) {
    try {
        if (!autoRecallEnabled() || !shouldAutoRecall(text)) return '';
        if (!existsSync(TOOL)) return '';
        const key = String(peerId ?? '');
        const now = Date.now();
        if (now - (last.get(key) ?? 0) < COOL_MS) return '';
        const STOP = /[，。、；：？！（）()「」【】,.\/\s]|与|和|的|在|这|那|是|有|没|把|被|对|给|从|到|以及|请问|怎么|什么|为什么|哪些|哪个|那个|搞|弄|做|查一下|找一下|一下/;
        const kws = widen([...new Set(String(text).split(STOP).filter((s) => s.length >= 2))]);
        if (!kws.length) return '';
        last.set(key, now);
        const out = execFileSync(process.execPath, [TOOL, ...kws, '--top', '3', '--any', '--json'], { encoding: 'utf8', timeout: 4000, cwd: WS });
        const arr = JSON.parse(out);
        if (!Array.isArray(arr) || !arr.length) {
            try {
                appendInjectionLines(autoRecallMissLines({ scope, peerId, kws, reason: 'no-hit' }));
                logger?.info?.('[auto-recall] 触发但 0 命中（已落账）');
            } catch {  }
            return '';
        }
        const data = arr.filter((r) => String(r.kind) === 'data').slice(0, 2);
        const zl = arr.filter((r) => String(r.kind) === 'ziliang').slice(0, 2);
        const rest = arr.filter((r) => !['data', 'ziliang'].includes(String(r.kind))).slice(0, 1);
        const pick = [...data, ...zl, ...rest].slice(0, 3);
        const gated = gateRecallPick(pick, { scope });
        if (gated.dropped.length) {
            const n = appendInjectionLines(autoRecallDropLines({ scope, peerId, dropped: gated.dropped }));
            try { logger?.info?.(`[auto-recall] 域闸拦截 ${gated.dropped.length} 条（落账 ${n} 行）`); } catch {  }
            if (!gated.kept.length) return '';
        }
        const rows = gated.kept.map((r) => `${String(r.name).slice(0, 56)}〔${r.path}〕`);
        const line = `〔本机〕${rows.join(' ｜ ')}`;
        if (line.length > MAX_LINE) return '';
        try { logger?.info?.(`[auto-recall] 注入 ${gated.kept.length} 条`); } catch {  }
        return line;
    } catch { return ''; }
}

const WIN_STOP = /^(?:的|了|吗|呢|啊|吧|是|有|没|在|这|那|和|与|怎么|什么|为什么|一下)$/;
function widen(tokens) {
    const out = [];
    for (const t of tokens) {
        out.push(t);
        if (t.length < 5) continue;
        for (let i = 0, n = 0; i + 3 <= t.length && n < 3; i += 2, n += 1) {
            const w = t.slice(i, i + 3);
            if (WIN_STOP.test(w)) continue;
            if (!/[\u4e00-\u9fffA-Za-z]/.test(w)) continue;
            out.push(w);
        }
    }
    return [...new Set(out)].slice(0, 9);
}
