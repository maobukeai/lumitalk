import type { KnowledgeItem } from './types';

// Only used to choose a starting point. Keep original pages in the table of contents.
const FRONT_BACK_MATTER_NORMALIZED_REGEX =
  /^(图书在版编目|cip|版权|版权信息|目录|总目录|封面|封底|扉页|书名页|前折页|后折页|勒口|出版说明|出版者的话|作者简介|译者简介|编者简介|关于作者|内容提要|内容简介|本书赞誉|各界赞誉|推荐与赞誉|专家赞誉|媒体赞誉|本书推荐|赞誉|推荐语|各界推荐|专家推荐|媒体推荐|名家推荐|名人推荐|名人.*好评|读者好评|总序|中文版序|中文版自序|推荐序|中文版推荐序|编辑序|译序|译者序|自序|再版序|再版自序|序言|序|前言|导言|导读|引子|引言|写给中国读者|致中国读者|致读者|新版说明|修订说明|献词|致谢|鸣谢|后记|附录|参考文献|注释|索引|copyright|tableofcontents|contents|cover|titlepage|preface|foreword|introduction|abouttheauthor|acknowledg|appendix|references|index)/i;

function normalizeTitleForMatterCheck(raw: string): string {
  return raw
    .trim()
    .replace(/[\s\u3000·•\-—_:：()（）【】[\]《》]/g, '')
    .toLowerCase();
}

export function getCardNonWhitespaceBodyLength(card: KnowledgeItem): number {
  return (card.rawSourceText || card.coreMechanism || card.summary || '')
    .replace(/\s+/g, '')
    .length;
}

function isLikelyCipCatalogBody(card: KnowledgeItem): boolean {
  const raw = (
    card.rawSourceText ||
    card.coreMechanism ||
    card.summary ||
    ''
  ).trim();
  if (!raw) return false;
  const compactHead = raw.slice(0, 600).replace(/[\s\u3000]+/g, '');
  if (
    compactHead.includes('图书在版编目') ||
    /cip数据核字/i.test(compactHead)
  ) {
    return true;
  }
  const first300 = raw.slice(0, 480);
  if (
    /isbn/i.test(first300) &&
    /(出版社|印次|字数)/.test(first300)
  ) {
    return true;
  }
  return false;
}

function isLikelyTableOfContentsBody(card: KnowledgeItem): boolean {
  const raw = (
    card.rawSourceText ||
    card.coreMechanism ||
    card.summary ||
    ''
  ).trim();
  if (!raw) return true;
  const lines = raw
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 3) return false;
  const chapterLineRegex =
    /^(?:第[一二三四五六七八九十百千万\d]+[章节回讲篇部节课]|(?:chapter|part|section)\s*\d+|序言|序|前言|译序|引子|后记|附录|致谢|目录|总目录)/i;
  const chapterLineCount = lines.filter((line) =>
    chapterLineRegex.test(line)
  ).length;
  if (chapterLineCount >= 3 && chapterLineCount / lines.length >= 0.4) {
    return true;
  }
  const shortNoSentenceLines = lines.filter(
    (line) => line.length <= 28 && !/[。！？!?]/.test(line)
  ).length;
  if (lines.length >= 5 && shortNoSentenceLines / lines.length >= 0.75) {
    return true;
  }
  return false;
}

export function isBoilerplateContentCard(card: KnowledgeItem): boolean {
  const chTitle = (card.chapterTitle || '').trim();
  const cardTitle = (card.title || '').trim();
  const primaryRaw = chTitle || cardTitle;
  if (!primaryRaw) return true;

  const normCh = normalizeTitleForMatterCheck(chTitle);
  const normCard = normalizeTitleForMatterCheck(cardTitle);
  if (
    (normCh.length > 0 && FRONT_BACK_MATTER_NORMALIZED_REGEX.test(normCh)) ||
    (normCard.length > 0 && FRONT_BACK_MATTER_NORMALIZED_REGEX.test(normCard))
  ) {
    return true;
  }
  if (isLikelyCipCatalogBody(card)) {
    return true;
  }
  if (isLikelyTableOfContentsBody(card)) {
    return true;
  }
  return false;
}
