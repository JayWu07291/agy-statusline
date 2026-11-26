const EN = {
  'label.context': 'Context',
  'label.usage': 'Usage',
  'label.weekly': 'Weekly',
  'label.approxRam': 'Approx RAM',
  'label.promptCache': 'Cache',
  'label.cacheHitRate': 'Cache hit',
  'label.rules': 'rules',
  'label.hooks': 'hooks',
  'label.cost': 'Cost',
  'label.today': 'Today',
  'label.week': 'Week',
  'label.tokens': 'Tokens',
  'label.sessionStarted': 'Started',
  'label.lastReply': 'Last reply',
  'label.compactions': 'Compactions',
  'status.limitReached': 'Limit reached',
  'status.allTodosComplete': 'All todos complete',
  'status.expired': 'expired',
  'format.resets': 'resets',
  'format.resetsIn': 'resets in',
  'format.absoluteTime': 'at {time}',
  'format.untilTime': 'until {time}',
  'format.in': 'in',
  'format.cache': 'cache',
  'format.out': 'out',
  'format.tok': 'tok',
  'format.tokPerSec': 'tok/s',
  'format.justNow': 'just now',
  'format.relativeTime': '{value} ago',
  'format.elapsed': '{value}% elapsed',
  'init.initializing': '[agy-statusline] Initializing...',
};

const ZH_HANT = {
  'label.context': '上下文',
  'label.usage': '額度',
  'label.weekly': '每週',
  'label.approxRam': '記憶體',
  'label.promptCache': '快取',
  'label.cacheHitRate': '快取命中',
  'label.rules': '規則',
  'label.hooks': 'hooks',
  'label.cost': '費用',
  'label.today': '今日',
  'label.week': '本週',
  'label.tokens': 'Tokens',
  'label.sessionStarted': '開始',
  'label.lastReply': '上次更新',
  'label.compactions': '壓縮次數',
  'status.limitReached': '已達上限',
  'status.allTodosComplete': '所有待辦已完成',
  'status.expired': '已過期',
  'format.resets': '重置於',
  'format.resetsIn': '重置倒數',
  'format.absoluteTime': '{time}',
  'format.untilTime': '至 {time}',
  'format.in': '輸入',
  'format.cache': '快取',
  'format.out': '輸出',
  'format.tok': 'tok',
  'format.tokPerSec': 'tok/s',
  'format.justNow': '剛剛',
  'format.relativeTime': '{value}前',
  'format.elapsed': '已過 {value}%',
  'init.initializing': '[agy-statusline] 初始化中...',
};

const ZH_HANS = {
  'label.context': '上下文',
  'label.usage': '额度',
  'label.weekly': '每周',
  'label.approxRam': '内存',
  'label.promptCache': '缓存',
  'label.cacheHitRate': '缓存命中',
  'label.rules': '规则',
  'label.hooks': 'hooks',
  'label.cost': '费用',
  'label.today': '今日',
  'label.week': '本周',
  'label.tokens': 'Tokens',
  'label.sessionStarted': '开始',
  'label.lastReply': '上次回复',
  'label.compactions': '压缩次数',
  'status.limitReached': '已达上限',
  'status.allTodosComplete': '所有待办已完成',
  'status.expired': '已过期',
  'format.resets': '重置于',
  'format.resetsIn': '重置倒数',
  'format.absoluteTime': '{time}',
  'format.untilTime': '至 {time}',
  'format.in': '输入',
  'format.cache': '缓存',
  'format.out': '输出',
  'format.tok': 'tok',
  'format.tokPerSec': 'tok/s',
  'format.justNow': '刚刚',
  'format.relativeTime': '{value}前',
  'format.elapsed': '已过 {value}%',
  'init.initializing': '[agy-statusline] 初始化中...',
};

const TABLES = {
  en: EN,
  zh: ZH_HANS,
  'zh-Hans': ZH_HANS,
  'zh-Hant': ZH_HANT,
  'zh-TW': ZH_HANT,
};

let currentLanguage = 'en';

export function setLanguage(lang) {
  currentLanguage = lang in TABLES ? lang : 'en';
}

export function getLanguage() {
  return currentLanguage;
}

export function isCjkLanguage() {
  return currentLanguage !== 'en';
}

export function t(key) {
  return TABLES[currentLanguage]?.[key] ?? EN[key] ?? key;
}

export function interpolate(template, params) {
  return template.replace(/\{(\w+)\}/g, (_, key) => (
    params[key] !== undefined ? String(params[key]) : `{${key}}`
  ));
}
