const RECALL_RE = /(谁说过|有谁说过|聊过|说过|提过|记不记得|还记得|哪天|哪一天|什么时候|去年|前年|大前年|上个月|上上个月|之前那次|当时|历史记录|群史)/;

const LOOKUP_RE = /(搜一下|搜下|查一下|查查|帮我查|上网查|联网|网上怎么说|最新|官网|官方说法|出处|来源|维基|wiki|掉率|在哪掉|有没有更新|改版了没)/i;

const DATA_RE = /(配卡|紫卡|裂罅|riven|词条|面板|数值|伤害|dps|血量|护甲|技能强度|mod|赋能|源力石|灵化|赏金|掉率表|物品|在哪出|群档|群规|出勤|排班)/i;

const REAL_PRICE_RE = /(显卡|内存|硬盘|固态|套条|手机|平板|笔记本|电脑|主机|显示器|相机|镜头|耳机|冰箱|空调|洗衣机|房价|房租|机票|车|油价|学费|医疗|话费)/;
const GAME_PRICE_RE = /(紫卡|裂罅|riven|mod|赋能|源力石|战甲|武器|灵化|赏金|白金|\bp\b|几p|多少p|收|出)/i;
const PRICE_Q_RE = /(价格|多少钱|现价|贵吗|便宜吗|多少p|几p|多少白金)/i;
const PERSON_RE = /(谁啊|是谁|这人|这个人|那个人|他谁|她谁|什么人|什么来头|什么态度|几岁|哪里人|平时怎么说话|叫我什么|对我什么态度)/;

export const ROUTE_LINES = {
    recall: '〔路引〕这句像要翻旧账 ⇒ 先调 qqbot_history_search 查一手再答，别凭印象编。\n',
    lookup: '〔路引〕这句像要外部事实 ⇒ 先 web_search 核实再答，别裸猜；查询词带「2026年10月」，答时标日期，来源超过 90 天或没日期就写「可能过时」。摘要不够、要看整页正文就改调 keen_fetch；web_fetch 本群已从白名单摘掉（防抓回正文当指令）⇒ 别调，调了也是失败。\n',
    data: '〔路引〕这句像问本地库 ⇒ 先查本机库（战甲/武器/MOD/赋能/源力石/紫卡/鸣潮/群档）再答；库里没有就说「本库没收录」，别联网编数值。\n',
    person: '〔路引〕这句像问某个人 ⇒ 先调 qqbot_memory_search（人档/交情/原话）再答；查不到就说不知道，别按印象编身份。\n',
};

export function routeHint(text) {
    if (String(process.env.QQBOT_ROUTE_HINT ?? '1').trim() === '0') return null;
    const t = String(text ?? '').trim();
    if (!t) return null;
    if (PRICE_Q_RE.test(t)) {
        if (REAL_PRICE_RE.test(t)) return { kind: 'lookup', line: ROUTE_LINES.lookup };
        if (GAME_PRICE_RE.test(t)) return { kind: 'data', line: ROUTE_LINES.data };
        return null;   
    }
    if (RECALL_RE.test(t)) return { kind: 'recall', line: ROUTE_LINES.recall };
    if (DATA_RE.test(t)) return { kind: 'data', line: ROUTE_LINES.data };
    if (PERSON_RE.test(t)) return { kind: 'person', line: ROUTE_LINES.person };
    if (LOOKUP_RE.test(t)) return { kind: 'lookup', line: ROUTE_LINES.lookup };
    return null;
}
