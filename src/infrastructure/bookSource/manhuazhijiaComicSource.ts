import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://www.manhuazhijia.cc';
export const MANHUAZHIJIA_CATALOG_URL = `${ORIGIN}/category?region=%E5%9B%BD%E6%BC%AB`;
const CATEGORY = { id: 'manhuazhijia-guoman', label: '国漫目录', dimension: 'cognition' } as const;
const PAGE_IMAGE_HOSTS = new Set(['s1.bzcdn.net', 's2.bzcdn.net', 's1.baozimh.com', 's2.baozimh.com']);
const COVER_IMAGE_HOSTS = new Set(['lain.bgm.tv', 'static-tw.baozimh.com']);
const CHAPTER_ID = /^\d{1,14}$/;
const WORK_PATH = /^\/comic\/([a-z0-9-]{1,107})$/;
const CHAPTER_PATH = /^\/chapter\/(\d{1,14})$/;
// These upstream chapter IDs were checked and serve pages from a different comic.
const MISROUTED_CHAPTER_IDS = new Set(['8693808', '9395806', '10599769']);

interface ManhuazhijiaWork {
  slug: string;
  title: string;
  imageSlug?: string;
}

// Independently verified CDN identities for existing works. The live catalogue
// does not depend on this table.
const KNOWN_WORK_METADATA = new Map<string, { author: string; imageSlug: string }>([
  ['douluodaluiijueshitangmen', { author: '唐家三少', imageSlug: 'douluodaluiijueshitangmen-shenmanjun' }],
  ['yirenzhixia', { author: '米二（天津动漫堂）', imageSlug: 'yirenzhixia-dongmantang' }],
  ['zhenhunjie', { author: '许辰', imageSlug: 'zhenhunjie-xuchen' }],
  ['biaoren', { author: '许先哲', imageSlug: 'biaoren-xinmanhua' }],
  ['yaoshenji', { author: '发飙的蜗牛', imageSlug: 'yaoshenji-taxuedongman' }],
  ['wuliuqiheibaishuanglong', { author: '核燃黑猫', imageSlug: 'wuliuqiheibaishuanglong-hexiaofengheranheimaoliyuanlian' }],
  ['kuaibawogedaizou', { author: '幽·灵', imageSlug: 'kuaibawogedaizou-youling' }],
  ['guweinanting', { author: '墨飞', imageSlug: 'guweinanting-mofei' }],
  ['quanzhigaoshou', { author: '阅文漫画', imageSlug: 'quanzhigaoshou-yuewenmanhua' }],
  ['wudongqiankun', { author: '天蚕土豆', imageSlug: 'wudonggankun-shenman' }],
  ['huyaoxiaohongniang', { author: '庹小新', imageSlug: 'huyaoxiaohongniang-xiaoxin' }],
  ['doupocangkong', { author: '天蚕土豆', imageSlug: 'doupocangqiong-zhiyinmankerenxiang' }],
  ['fanrenxiuxianchuan', { author: '忘语', imageSlug: 'fanrenxiuxianchuan-wangyuhehedangaoyue' }],
  ['dawangraoming', { author: '阅动文化', imageSlug: 'dawangraoming-yuedongwenhua' }],
  ['douluodalu', { author: 'Dr.大吉、Bart.D', imageSlug: 'douluodalu-fengxuandongman' }],
  ['douluodaludisanbulongwangchuanshuo', { author: '唐家三少', imageSlug: 'douluodaludisanbulongwangchuanshuo-shenmanjun' }],
  ['modaozushi', { author: '落地成球', imageSlug: 'modaozushi-qieyingshi' }],
  ['tianguancifu', { author: '墨香铜臭', imageSlug: 'tianguansifu-baimengshemoxiangtongchoustaremberjinjiangwenxuecheng' }],
  ['yaoguaimingdan', { author: '糖人家', imageSlug: 'yaoguaimingdan-tangrenjia' }],
  ['yuanzun', { author: '天蚕土豆', imageSlug: 'yuanzun-weitianchuanmei' }],
  ['yulingshi', { author: '格林-D（时代漫王）', imageSlug: 'yulingshi-shidaimanwang2' }],
  ['touxingjiuyuetian', { author: '周洪滨', imageSlug: 'touxingjiuyuetian-zhouhongbingongzuoshi' }],
  ['longzu', { author: '江南', imageSlug: 'longzu-zhiyindongman' }],
  ['yashe', { author: '玄色、晓泊', imageSlug: 'yashe-xuansexiaobo' }],
  ['lanxizhen', { author: 'MTJJ、孙呱', imageSlug: 'lanxizhen-mtjjsungu' }],
  ['feirenzai', { author: '分子互动', imageSlug: 'feirenzai-fenzihudong' }],
  ['1031wanshengjie', { author: '分子互动', imageSlug: '1031moshengjie-fenzihudong' }],
  ['shiguangdailiren', { author: '哔哩哔哩国创', imageSlug: 'shiguangdailiren-jiuchuandongmanshixin' }],
  ['quanzhifashi', { author: '乱', imageSlug: 'quanzhifashi-yuewenmanhua' }],
  ['huajianghuzhibuliangren', { author: '若森数字编著', imageSlug: 'huajianghuzhibuliangren-chengshidongmanruosenshuzi' }],
  ['xinghaibiaoshi', { author: '颜开', imageSlug: 'xinghaibiaoshi-manyanxingkong' }],
  ['baiyaopu', { author: '裟椤双树、鱼悠乐', imageSlug: 'baiyaopu-manyueyoupinshaluoshuangshuyuyoule' }],
  ['changgexing', { author: '夏达', imageSlug: 'changgexing-zuozhexiada' }],
  ['wangpaiyushi', { author: '佟遥', imageSlug: 'wangpaiyushi-tongyao' }],
  ['wojiadashixiongnaoziyoukeng', { author: '凌宇沫', imageSlug: 'wojiadashixiongnaoziyoukeng-juxiangmanhua' }],
  ['chufeng', { author: '白猫骑士', imageSlug: 'chufeng-baimaoqishi' }],
  ['maozhiming', { author: '淳良猴子', imageSlug: 'maozhiming-houchunliangtangrenjia' }],
  ['qinxia', { author: '夜咏星', imageSlug: 'qinxiazhicaijixiren-chayangdaxia' }],
  ['linglongyuekuichuan', { author: '艺画开天', imageSlug: 'linglongyuekuichuan-yihuakaitian' }],
  ['xingwushenjue', { author: '踏雪动漫', imageSlug: 'xingwushenjue-taxuedongman' }],
  ['xianwudizun', { author: '六界三道', imageSlug: 'xianwudizun-erciyuandongman' }],
  ['wuliandianfeng', { author: '噼咔噼', imageSlug: 'wuliandianfeng-pikapi' }],
  ['jueshiwushen', { author: '净无痕', imageSlug: 'jueshiwushen-yunduanmanhua' }],
  ['nitianxieshen', { author: '火星引力', imageSlug: 'nitianxieshen-erciyuandongman' }],
  ['lingjianzun', { author: '云天空', imageSlug: 'lingjianzun-iciyuandongman' }],
  ['nitianzhizun', { author: '掌阅文化', imageSlug: 'nitianzhizun-zhangyuewenhua' }],
  ['fengnitianxia', { author: '桔子茶', imageSlug: 'fengnitianxia-samanhua' }],
  ['chuanyuexiyuan3000hou', { author: '小小作文', imageSlug: 'chuanyuexiyuan3000hou-samanhua' }],
  ['baozoulinjia', { author: '极乐鸟', imageSlug: 'baozoulinjia-jileniao' }],
  ['hulizhisheng', { author: '光线君', imageSlug: 'hulizhisheng-guangxianjun' }],
  ['yitiaogou', { author: '使徒子', imageSlug: 'yitiaogou-shituzi' }],
  ['heshendarenqiushouyang', { author: '伊凯', imageSlug: 'heshendarenqiushouyang-yikai' }],
  ['lanchi', { author: '徐璐 AKO', imageSlug: 'lanchi-xuluako' }],
  ['jipinjiading', { author: '神漫君', imageSlug: 'jipinjiading-shenmanjun' }],
  ['langmanchuanshuo', { author: 'HeHe', imageSlug: 'langmanchuanshuo-hehe' }],
  ['nitianjianshen', { author: '无罪', imageSlug: 'nitianjianshen-chuanqimanye' }],
  ['moyerenjianyu', { author: '电子仙草、飒漫画创作组', imageSlug: 'moyerenjianyu-sasadongman' }],
  ['fanpaichushihua', { author: '唐漫文化', imageSlug: 'fanpaichushihua-zhubicuznbianjumoyoutangmanwenhua' }],
  ['jiemoren', { author: '张三疯', imageSlug: 'jiemoren-zhangsanfeng' }],
  ['nizaixingguangshenchu', { author: '语笑阑珊', imageSlug: 'nizaixingguangshenchu-yuxiaolanshanjinjiangwenxuechengliangzhimao' }],
  ['shiyichanganwangye', { author: '花卷', imageSlug: 'shiyichanganwangye-dongmantangannuohuajuanxiaoxian' }],
  ['shiyichanganjiangjun', { author: '马舒妍、乔乔、小仙', imageSlug: 'shiyichanganjiangjun-dongmantangmashuyanqiaoqiaoxiaoxian' }],
  ['shiyichangangongzi', { author: '乔乔', imageSlug: 'shiyichangangongzi-dongmantang' }],
  ['tianxingdieshi', { author: '黑一', imageSlug: 'tianxingyishi-zhiyindongman' }],
  ['chimaochuan', { author: '徐璐', imageSlug: 'chimaochuan-xulu' }],
  ['toutiaodoushita', { author: '幽·灵', imageSlug: 'toutiaodushita-youling' }],
  ['tianmeideyaohen', { author: '伊凯、锐思', imageSlug: 'tianmeideyaohen-ruisiyikai' }],
  ['douluodaluwaichuanshenjiechuanshuo', { author: '唐家三少', imageSlug: 'douluodaluwaichuanshenjiechuanshuo-shenman' }],
  ['doupocangkongzhidazhuzai', { author: '天蚕土豆', imageSlug: 'doupocangqiongzhidazhuzai-dazhouhuyu' }],
]);

function parseSourceUrl(rawUrl: string | URL): URL | null {
  const address = String(rawUrl);
  if (/[\\\r\n\t]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(address)) return null;
  try {
    const url = new URL(address, ORIGIN);
    return url.origin === ORIGIN && !url.username && !url.password && !url.hash ? url : null;
  } catch {
    return null;
  }
}

export function isManhuazhijiaCatalogUrl(rawUrl: string | URL): boolean {
  const url = parseSourceUrl(rawUrl);
  if (!url || url.pathname !== '/category') return false;
  const regions = url.searchParams.getAll('region');
  const themes = url.searchParams.getAll('theme');
  const pages = url.searchParams.getAll('page');
  return regions.length === 1 && regions[0] === '国漫' && themes.length <= 1 &&
    (themes.length === 0 || themes[0] === '全部') &&
    pages.length <= 1 && (pages.length === 0 || /^[1-9]\d{0,14}$/.test(pages[0] ?? '')) &&
    [...url.searchParams.keys()].every((key) => key === 'region' || key === 'theme' || key === 'page');
}

export function isManhuazhijiaPublicPageUrl(url: URL): boolean {
  if (url.origin !== ORIGIN || url.username || url.password || url.hash) return false;
  return isManhuazhijiaCatalogUrl(url) || (!url.search && (WORK_PATH.test(url.pathname) || CHAPTER_PATH.test(url.pathname)));
}

function readWorkSlug(rawUrl: string | URL): string | undefined {
  const url = parseSourceUrl(rawUrl);
  if (!url || url.search) return undefined;
  return WORK_PATH.exec(url.pathname)?.[1];
}

export function resolveManhuazhijiaPreviewWork(catalogUrl: string, downloadUrl?: string): string | null {
  if (!isManhuazhijiaCatalogUrl(catalogUrl) || !downloadUrl) return null;
  const slug = readWorkSlug(downloadUrl);
  return slug ? `${ORIGIN}/comic/${slug}` : null;
}

function cleanLabel(html: string): string {
  const text = decodeXmlEntities(html.replace(/<[^>]*>/g, ' '));
  // Some titles from the catalog encode parentheses without a trailing semicolon.
  const entities = text.replace(/(&#(?:x[\da-fA-F]+|\d+));?/g, '$1;');
  return decodeXmlEntities(entities).replace(/\s+/g, ' ').trim();
}

function readCover(raw: string | undefined): URL | null {
  if (!raw?.startsWith('https://')) return null;
  try {
    const url = new URL(raw);
    return !url.port && !url.username && !url.password && !url.hash && COVER_IMAGE_HOSTS.has(url.hostname)
      ? url
      : null;
  } catch {
    return null;
  }
}

export function parseManhuazhijiaCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isManhuazhijiaCatalogUrl(requestedUrl)) throw new Error('漫画之家目录地址无效。');
  const page = Number(requestedUrl.searchParams.get('page') ?? 1);
  const books = new Map<string, BookSourceBookItem>();
  let nextPageUrl: string | undefined;
  for (const [, attributes = '', label = ''] of html.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const href = readAttribute(attributes, 'href');
    if (!href) continue;
    if (hasClass(attributes, 'page-btn') && cleanLabel(label) === '下一页') {
      const target = parseSourceUrl(href);
      if (target && isManhuazhijiaCatalogUrl(target) && Number(target.searchParams.get('page')) === page + 1) {
        nextPageUrl = target.href;
      }
    }
    if (!hasClass(attributes, 'comics-card')) continue;
    const slug = readWorkSlug(href);
    const title = cleanLabel(/<p\s+class=["']title["'][^>]*>([\s\S]*?)<\/p>/i.exec(label)?.[1] ?? '').slice(0, 200);
    if (!slug || !title || books.has(slug)) continue;
    const cover = readCover(readAttribute(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/i.exec(label)?.[1] ?? '', 'src'));
    const known = KNOWN_WORK_METADATA.get(slug);
    books.set(slug, {
      id: `manhuazhijia-${slug}`,
      code: slug.slice(0, 60),
      title,
      author: known?.author ?? '',
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `manhuazhijia/${slug}.comic.json`,
      sizeBytes: 0,
      ...(cover ? { coverUrl: cover.href } : {}),
      downloadUrl: `${ORIGIN}/comic/${slug}`,
      comicReadingHint: 'webtoon',
      ...(known ? { comicLanguageTag: 'zh-CN' } : {}),
    });
  }
  if (!books.size && !nextPageUrl) throw new Error('漫画之家未返回可读的漫画目录，请稍后重试。');
  return {
    schemaVersion: 1,
    protocol: 'manhuazhijia_html',
    sourceName: '漫画之家',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

function readAttribute(attributes: string, name: string): string | undefined {
  const match = attributes.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  const token = match?.[1] ?? match?.[2];
  return token === undefined ? undefined : decodeXmlEntities(token).trim();
}

function hasClass(attributes: string, name: string): boolean {
  return readAttribute(attributes, 'class')?.split(/\s+/).includes(name) ?? false;
}

function parseManhuazhijiaChapters(html: string): Array<{ id: string; title: string; chapterNumber?: string }> {
  const chapters = new Map<string, { id: string; title: string; chapterNumber?: string }>();
  for (const anchor of html.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const [, attributes = '', label = ''] = anchor;
    if (!hasClass(attributes, 'chapter-item')) continue;
    const url = readAttribute(attributes, 'href');
    const id = url && CHAPTER_PATH.exec(url)?.[1];
    if (!id || chapters.has(id) || MISROUTED_CHAPTER_IDS.has(id)) continue;
    const title = (readAttribute(attributes, 'title') || decodeXmlEntities(label.replace(/<[^>]*>/g, '')))
      .replace(/\s+/g, ' ').trim().slice(0, 180);
    if (!title) continue;
    const chapterNumber = title.match(/^(?:第\s*)?(\d+(?:\.\d+)?)(?=[话話回章\s.、：:]|$)/)?.[1];
    chapters.set(id, { id, title, ...(chapterNumber ? { chapterNumber } : {}) });
  }
  if (!chapters.size) throw new Error('漫画之家未返回可读的章节目录，请稍后重试。');
  return [...chapters.values()].reverse();
}

export function parseManhuazhijiaWorkPage(html: string, workUrl: string) {
  const slug = readWorkSlug(workUrl);
  const title = cleanLabel(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '');
  if (!slug || !title) throw new Error('漫画之家作品详情无效。');
  for (const [, attributes = ''] of html.matchAll(/<link\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    if (readAttribute(attributes, 'rel') !== 'canonical') continue;
    const href = readAttribute(attributes, 'href');
    if (!href || readWorkSlug(href) !== slug) throw new Error('漫画之家作品详情与目录不符。');
  }
  const coverTag = /<div\s+class=["']cover-wrapper["'][^>]*>\s*<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/i.exec(html)?.[1];
  const cover = readCover(coverTag && readAttribute(coverTag, 'src'));
  const coverImageSlug = cover?.hostname === 'static-tw.baozimh.com'
    ? /^\/cover\/([a-z0-9-]+)\.(?:jpe?g|png|webp)$/i.exec(cover.pathname)?.[1]
    : undefined;
  const imageSlug = KNOWN_WORK_METADATA.get(slug)?.imageSlug ?? coverImageSlug;
  const work: ManhuazhijiaWork = { slug, title, ...(imageSlug ? { imageSlug } : {}) };
  return { work, chapters: parseManhuazhijiaChapters(html) };
}

export function buildManhuazhijiaChapterUrl(chapterId: string): string {
  if (!CHAPTER_ID.test(chapterId)) throw new Error('漫画之家章节地址无效。');
  return `${ORIGIN}/chapter/${chapterId}`;
}

function readPageImage(raw: string): { url: string; imageSlug: string } | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash ||
        !PAGE_IMAGE_HOSTS.has(url.hostname) || /[\\\r\n\t]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(raw)) return null;
    const imageSlug = url.pathname.match(/^\/[fs]comic\/([a-z0-9-]+)\/[a-z0-9_-]+\/[a-z0-9_-]+\/\d+\.(?:jpe?g|png|webp)$/i)?.[1];
    return imageSlug ? { url: url.toString(), imageSlug } : null;
  } catch {
    return null;
  }
}

export function parseManhuazhijiaPages(html: string, work: ManhuazhijiaWork): ComicPageRef[] {
  const readerTitle = cleanLabel(/<div\b[^>]*\bid=["']topBar["'][^>]*>[\s\S]*?<div\s+class=["']title["'][^>]*>([\s\S]*?)<\/div>/i.exec(html)?.[1] ?? '');
  if (readerTitle.normalize('NFKC') !== work.title.normalize('NFKC')) {
    throw new Error('漫画之家返回的页面与当前作品不符，请选择其他章节。');
  }
  const pages = new Set<string>();
  // A recognizable CDN cover identifies the work even when its catalog slug is an alias.
  // Without one, require the reader's directory to match the verified work slug.
  let expectedDirectory = work.imageSlug;
  for (const [, attributes = ''] of html.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    if (!hasClass(attributes, 'manga-img')) continue;
    const image = readPageImage(readAttribute(attributes, 'data-src') ?? readAttribute(attributes, 'src') ?? '');
    if (!image) continue;
    if (!expectedDirectory && (image.imageSlug === work.slug || image.imageSlug.startsWith(`${work.slug}-`))) {
      expectedDirectory = image.imageSlug;
    }
    if (image.imageSlug !== expectedDirectory) throw new Error('漫画之家返回的页面与当前作品不符，请选择其他章节。');
    pages.add(image.url);
  }
  if (!pages.size) throw new Error('漫画之家未返回可读的正文图片，请稍后重试或选择其他章节。');
  return [...pages].map((src, index) => ({ index, src }));
}
