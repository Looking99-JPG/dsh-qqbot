const TAG_MAP = {
  LINE_SEPARATOR: '\n',
  ENERGY: '能量',
  SHIELD: '护盾',
  SHIELD_RECHARGE_DELAY: '护盾恢复延迟',
  SECONDARY_FIRE: '次要射击',
  AFFINITY_SHARE: '经验共享',
  USE: '使用',
  ACTIVATE_ABILITY_1: '施放一技能',
  PRE_ATTACK: '攻击前',
  LOWER_IS_BETTER: '',
  UNAIRU_CLEAN: 'Unairu',
  NARAMON_CLEAN: 'Naramon',
  ZENURIK_CLEAN: 'Zenurik',
  MADURAI_CLEAN: 'Madurai',
  VAZARIN_CLEAN: 'Vazarin',
  HEALTH: '生命值',
  DAMAGE: '伤害',
  CRIT: '暴击',
  STATUS: '异常状态',
  IMPACT: '冲击',
  PUNCTURE: '穿刺',
  SLASH: '切割',
  HEAT: '火焰',
  COLD: '冰冻',
  ELECTRICITY: '电击',
  TOXIN: '毒素',
  RADIATION: '辐射',
  MAGNETIC: '磁力',
  VIRAL: '病毒',
  CORROSIVE: '腐蚀',
  GAS: '毒气',
  BLAST: '爆炸',
  TRUE: '真实',
  VOID: '虚空',
  SENTIENT: 'Sentient',
  TAURON: 'Tauron',
  OVERGUARD: '超宏防护',
};

const TOKEN_MAP = {
  PERCENT: 'X',
  AMOUNT: 'X',
  VALUE: 'X',
  DAMAGE: 'X',
  RADIUS: 'X',
  RANGE: 'X',
  ENERGY: 'X',
  DURATION: 'X',
  TIME: 'X',
  STACKS: 'X',
  STRENGTH: 'X',
  MAX: 'X',
  HEAL: 'X',
  HEALING: 'X',
  SPEED: 'X',
  ARMOUR: 'X',
  ARMOR: 'X',
  CHANCE: 'X',
  COUNT: 'X',
  DISTANCE: 'X',
  HEALTH: 'X',
  SHIELD: 'X',
  DELAY: 'X',
  MULT: 'X',
  ANGLE: 'X',
  COUNT_MAX: 'X',
  NAME: '目标',
  WEAPON: '该武器',
  ITEM: '该物品',
  ABILITY: '该技能',
};

export function stripZeroWidth(input) {
  if (typeof input !== 'string') return input;
  return input.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
}

export function stripHtml(input) {
  if (typeof input !== 'string') return input;
  return stripZeroWidth(input)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

export function cleanRichText(input, opts = {}) {
  if (typeof input !== 'string') return input;
  const replaceTokens = opts.replaceTokens !== false;
  let s = stripZeroWidth(input);

  s = s.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\\r/g, '\n');

  s = s.replace(/<([A-Za-z0-9_]+)>/g, (m, tag) => {
    const up = tag.toUpperCase();
    if (Object.prototype.hasOwnProperty.call(TAG_MAP, up)) return TAG_MAP[up];
    if (/^DT_.*_COLOR$/.test(up)) return '';
    if (/^DT_[A-Z0-9_]+$/.test(up)) return '';
    if (/^(LOWER_IS_BETTER|LINE_SEPARATOR|ENERGY|SHIELD|AFFINITY_SHARE|SECONDARY_FIRE|PRE_ATTACK|USE|ACTIVATE_ABILITY_\d+|(UNAIRU|NARAMON|ZENURIK|MADURAI|VAZARIN)_CLEAN)$/.test(up)) {
      return TAG_MAP[up] || '';
    }
    return '';
  });
  s = s.replace(/<\/?(?:b|i|em|strong|span|div|p|h[1-6]|br|ul|ol|li|small|font|a)\b[^>]*>/gi, (m) =>
    /^<br/i.test(m) ? '\n' : ''
  );
  s = s.replace(/<\/?[A-Za-z][A-Za-z0-9_:-]*(?:\s[^>]*)?\/?>/g, '');

  if (replaceTokens) {
    s = s.replace(/\|([A-Z][A-Z0-9_]*)\|/g, (m, token) => TOKEN_MAP[token] || 'X');
    s = s.replace(/\{([A-Z][A-Z0-9_]*)\}/g, (m, token) => TOKEN_MAP[token] || 'X');
  }

  s = s.replace(/\r\n?/g, '\n');
  s = s.replace(/[ \t]+\n/g, '\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  s = s.replace(/[ \t]{2,}/g, ' ');
  return s.trim();
}

export function cleanDisplayText(input) {
  return cleanRichText(input, { replaceTokens: false });
}

export const __test__ = { TAG_MAP, TOKEN_MAP };