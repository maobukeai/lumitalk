import type { VoiceSession } from '../domain/types';
import type { KeyValueStorage } from '../infrastructure/storage/secretStore';
import type { EnhancedBookShelfItem } from '../domain/libraryEngine';
import { firstBookExercise, pickNextScenarioForBook, type UserInterestId } from '../content/dialogueScenarios';
import { pickReadingExercise } from '../content/spokenExercises';

export const DIALOGUE_RESUME_KEY = 'lumitalk.v57.dialogue_resume.v1';

/** A chosen book is not a practice record. Only resume a surviving primary
 * reference from a real conversation. Tool citations may refer to other books. */
export function mostRecentBookCall(
  books: readonly EnhancedBookShelfItem[],
  calls: readonly Pick<VoiceSession, 'loadedKnowledgeIds' | 'transcript' | 'createdAt' | 'isDemo' | 'status'>[],
) {
  const cardIds = new Map<string, number>();
  for (const call of calls) {
    if (call.isDemo || call.status === 'active' ||
        !call.transcript.some(t => t.role === 'user' && t.text.trim())) continue;
    const id = call.loadedKnowledgeIds[0];
    const timestamp = Date.parse(call.createdAt);
    if (id && timestamp > (cardIds.get(id) ?? -Infinity)) cardIds.set(id, timestamp);
  }
  if (!cardIds.size) return null;
  let latest: {
    book: EnhancedBookShelfItem;
    chapterId: string;
    chapterTitle: string;
    cardId: string;
  } | null = null;
  let best = -Infinity;
  for (const book of books) {
    for (const chapter of book.chapters) {
      for (const card of chapter.cards) {
        const time = cardIds.get(card.id);
        if (time === undefined || time <= best) continue;
        best = time;
        latest = { book, chapterId: chapter.chapterId, chapterTitle: chapter.chapterTitle, cardId: card.id };
      }
    }
  }
  return latest;
}

type Location = { bookId: string; cardId: string | null };
type Resume = Location & { recent: string[]; scope: 'book_only' | 'section_only' };
const writes = new WeakMap<KeyValueStorage, Promise<void>>();
const validId = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 512 && /^[\p{L}\d:_.-]+$/u.test(s);

function recentIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(id => typeof id === 'string' &&
    /^(?:sc-|call-|discussion-|reading-)[a-zA-Z0-9_.-]{1,96}$/.test(id)).slice(-20) : [];
}

/** Only stable IDs. Never retain excerpts, names, grant flags, or a live connection.
 * Serializing writes prevents a slow previous choice from replacing the newest one. */
export function rememberDialogue(storage: KeyValueStorage, target: Location | null,
  scope: string, recent: readonly string[]): Promise<void> {
  const record: Resume | null = target && validId(target.bookId) && validId(target.cardId)
    ? { bookId: target.bookId, cardId: target.cardId, recent: recentIds(recent),
        scope: scope === 'book_only' ? 'book_only' : 'section_only' }
    : null;

  const save = async () => {
    if (record) await storage.setItem(DIALOGUE_RESUME_KEY, JSON.stringify(record));
    else await storage.removeItem(DIALOGUE_RESUME_KEY);
  };
  const pending = writes.get(storage);
  const job = (pending ? pending.then(save) : save()).catch(() => undefined);
  writes.set(storage, job);
  void job.then(() => { if (writes.get(storage) === job) writes.delete(storage); });
  return job;
}

export async function readDialogue(storage: KeyValueStorage): Promise<Resume | null> {
  try {
    await writes.get(storage);
    const raw = await storage.getItem(DIALOGUE_RESUME_KEY);
    if (!raw || raw.length > 5000) return null;
    const value = JSON.parse(raw) as Partial<Resume> | null;
    if (!value || !validId(value.bookId) || !validId(value.cardId)) return null;
    return { bookId: value.bookId, cardId: value.cardId, recent: recentIds(value.recent),
      scope: value.scope === 'book_only' ? 'book_only' : 'section_only' };
  } catch {
    return null;
  }
}

/** Rebuild all labels from the current library. A deleted or moved card never
 * silently selects a different passage from the same book. */
export function resolveDialogue(saved: Resume, books: readonly EnhancedBookShelfItem[],
  userInterests: UserInterestId[]) {
  const book = books.find(b => b.id === saved.bookId);
  const chapter = book?.chapters.find(ch => ch.cards.some(c => c.id === saved.cardId));
  if (!book || !chapter) return null;
  const target = { bookId: book.id, bookTitle: book.title,
    chapterId: chapter.chapterId, chapterTitle: chapter.chapterTitle, cardId: saved.cardId };
  const context = { source: book.source, title: book.title, dimension: book.dimension,
    chapterTitle: chapter.chapterTitle, categoryId: book.categoryId, userInterests };
  const previous = saved.recent.at(-1);
  const next = previous?.startsWith('reading-recite-') ? pickReadingExercise('recite', book.dimension, saved.recent)
    : previous?.startsWith('reading-retell-') ? pickReadingExercise('retell', book.dimension, saved.recent)
    : previous?.startsWith('reading-recall-') ? pickReadingExercise('recall', book.dimension, saved.recent)
    : previous ? pickNextScenarioForBook(context, saved.recent, previous)
    : firstBookExercise(context);
  return { target, scope: saved.scope, next };
}
