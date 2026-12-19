const RE_THINK_BUILD = /(配卡|配装|出卡|赋能|源力石|紫卡|移植|极化|dps|面板|搭配|配队|配个|帮配|怎么配)/i;
const RE_THINK_COMPARE = /(对比|比较|哪个|哪把|哪套|选哪|怎么选|推荐|区别|优劣|值不值|该不该|还是.{0,6}好|vs\b)/i;
const RE_THINK_RECALL = /(去年|前年|大前年|昨天|前天|上周|上上周|上个月|上上个月|之前|以前|当时|那天|那天晚上|哪一天|哪天|什么时候|历史|记录|聊过|说过|提过|回忆|记不记得|还记得|谁说过|有谁)/i;
const RE_THINK_LOOKUP = /(查|搜|联网|网上|最新|资料|机制|掉率|在哪|出处|来源|官方|维基|wiki|版本|攻略)/i;
export function classifyThinkTier(text) {
    const t = String(text ?? '');
    if (!t) return 'chat';
    if (RE_THINK_BUILD.test(t)) return 'build';
    if (RE_THINK_COMPARE.test(t)) return 'compare';
    if (RE_THINK_RECALL.test(t)) return 'recall';
    if (RE_THINK_LOOKUP.test(t)) return 'lookup';
    return 'chat';
}
