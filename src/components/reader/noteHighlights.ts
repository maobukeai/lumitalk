import { type CfiReader, findNoteRange } from './noteRange';
import type { NoteHighlightAppearance } from '../../domain/noteHighlight';

type Quote = { id: string; cardId: string; passage: string; highlight?: NoteHighlightAppearance };
type Highlight = NoteHighlightAppearance & { noteId: string; passage: string; range: Range };
type Layer = { overlayer: AnnotationOverlay; painted: Map<string, Highlight> };
type Draw = (rects: DOMRectList | DOMRect[]) => SVGElement;

export interface AnnotationOverlay {
  add(key: string, range: Range, draw: Draw): void;
  remove(key: string): void;
}

/** 按 iframe 和浮层隔离缓存。原文不变时，直接把已解析的范围交给 foliate 的 Overlayer。 */
export class NoteHighlights {
  private readonly layers = new WeakMap<Document, Layer>();
  private readonly nodeIds = new WeakMap<Node, number>();
  private nextId = 1;

  private nodeId(node: Node) {
    const known = this.nodeIds.get(node);
    if (known !== undefined) return known;
    const id = this.nextId++;
    this.nodeIds.set(node, id);
    return id;
  }

  // 临时键只用于同一文档内的去重和点按。跨会话定位仍使用引擎生成的 CFI。
  private key(range: Range) {
    return ['lt-note', this.nodeId(range.startContainer), range.startOffset,
      this.nodeId(range.endContainer), range.endOffset].join(':');
  }

  noteId(doc: Document | null, value: string | Range) {
    const layer = doc && this.layers.get(doc);
    return layer?.painted.get(typeof value === 'string' ? value : this.key(value))?.noteId;
  }

  async sync(
    view: CfiReader,
    entry: { doc: Document; overlayer: AnnotationOverlay; index: number },
    cardId: string,
    notes: readonly Quote[],
    defaults: NoteHighlightAppearance,
    draw: (appearance: NoteHighlightAppearance) => Draw,
    isActive: () => boolean,
  ) {
    if (!isActive()) return;
    const { doc, overlayer, index } = entry;
    let layer = this.layers.get(doc);
    if (!layer || layer.overlayer !== overlayer) {
      layer = { overlayer, painted: new Map() };
      this.layers.set(doc, layer);
    }
    const { painted } = layer;
    const byId = new Map(Array.from(painted.values(), item => [item.noteId, item]));
    const keep = new Set<string>();
    let started = performance.now();
    for (const { id, cardId: section, passage, highlight } of notes) {
      if (section !== cardId || !passage.trim()) continue;
      if (performance.now() - started >= 8) {
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (!isActive()) return;
        started = performance.now();
      }
      const { color, style, cfi } = highlight ?? defaults;
      const last = byId.get(id);
      try {
        const range = last?.passage === passage && last.cfi === cfi
          ? last.range : findNoteRange(view, doc, index, passage, cfi);
        if (!range) continue;
        const key = this.key(range);
        // 同一处可有多条想法。笔记按时间倒序，优先响应最新一条。
        if (keep.has(key)) continue;
        const prior = painted.get(key);
        if (!prior || prior.style !== style || prior.color !== color) {
          overlayer.add(key, range, draw({ color, style }));
        }
        keep.add(key);
        if (!prior || prior.noteId !== id || prior.range !== range || prior.color !== color || prior.style !== style) {
          painted.set(key, { range, noteId: id, passage, color, style, cfi });
        }
      } catch {
        // 单个过期位置不能影响后续划线。
      }
    }
    for (const key of painted.keys()) {
      if (keep.has(key)) continue;
      try {
        overlayer.remove(key);
        painted.delete(key);
      } catch {
        // 保留记录，下次刷新时重试。
      }
    }
  }
}
