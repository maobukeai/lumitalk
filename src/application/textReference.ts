import type { AdvisorKnowledgeSnippet } from '../ports/coach';
import type { EndpointConfig, KnowledgeItem } from '../domain/types';
import { sanitizeTextForExternal } from '../domain/knowledgeEngine';
import { COMIC_DISCUSSION_GUIDE, isComicManifestText, sectionExcerpt } from '../domain/readingText';

export type TextDestination = Pick<EndpointConfig, 'id' | 'model' | 'baseUrl'>;
export interface TextDelivery {
  destination: TextDestination;
  reference: AdvisorKnowledgeSnippet | null;
}

/** One projection for approval and dispatch. Deliberately excludes personal annotations. */
export function onlineReference(item: KnowledgeItem): AdvisorKnowledgeSnippet {
  if (item.localOnly) throw new Error('本节仅限本机，请重新选择参考内容。');
  if (isComicManifestText(item.rawSourceText)) {
    return { id: item.id, title: '所选漫画章节', summary: COMIC_DISCUSSION_GUIDE, mantra: '' };
  }
  if (item.source === 'user' && item.rawSourceText?.trim()) {
    return {
      id: item.id,
      title: '所选章节',
      summary: sanitizeTextForExternal(sectionExcerpt(item)),
      mantra: '',
      sourceExcerpt: true,
    };
  }
  return {
    id: item.id, title: sanitizeTextForExternal(item.title),
    mantra: sanitizeTextForExternal(item.mantra),
    summary: sanitizeTextForExternal(item.summary),
    coreMechanism: sanitizeTextForExternal(item.coreMechanism),
  };
}

export function textDelivery(endpoint: TextDestination, item?: KnowledgeItem | null): TextDelivery {
  const { id, model, baseUrl } = endpoint;
  return {
    destination: { id, model, baseUrl },
    reference: item ? onlineReference(item) : null,
  };
}

export function verifyTextDelivery(
  approved: TextDelivery | undefined, endpoint: TextDestination, current?: KnowledgeItem | null,
) {
  if (!approved) {
    if (current?.source === 'user') throw new Error('请先预览并确认本节原文。');
    return;
  }
  const prev = approved.destination;
  if (prev.id !== endpoint.id || prev.model !== endpoint.model || prev.baseUrl !== endpoint.baseUrl) {
    throw new Error('文字服务已变更，请重新确认。');
  }
  const reference = current ? onlineReference(current) : null;
  if (JSON.stringify(approved.reference) !== JSON.stringify(reference)) {
    throw new Error('参考内容或权限已更改，请重新确认。');
  }
}
