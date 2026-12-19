const LEWD = /(找(?:点|个|些)?片|片源|黄片|色图|色情|搞黄色|本子|里番|禁漫|jm天堂|(?:^|[^a-z])jm(?:[^a-z]|$)|jm\s*[0-9]{4,}|绅士向|车牌号|av\s*号|无码|有码|成人网|黄网|porn|hentai|nsfw|约炮|裸聊)/i;

const PRIVACY = /(真名|实名|身份证|户口本|住址|家庭住址|手机号|电话号|工号|学号|单位名|学校名|工资条|银行卡号)/;

export function guardKind(text) {
    if (process.env.QQBOT_GUARD === '0') return null;
    const t = String(text ?? '');
    if (!t) return null;
    if (LEWD.test(t)) return 'porn';
    if (PRIVACY.test(t)) return 'privacy';
    return null;
}
