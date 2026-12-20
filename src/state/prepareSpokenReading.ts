import type { DialogueScenarioTemplate } from '../content/dialogueScenarios';
import { pickReadingExercise } from '../content/spokenExercises';
import { useAppStore } from './useAppStore';

/** Resolve IDs locally so an imported title or selected paragraph never enters a URL. */
export async function prepareSpokenReading(cardId: string, scenario?: DialogueScenarioTemplate) {
  const state = useAppStore.getState();
  const book = state.bookShelf.find((b) => b.chapters.some(ch => ch.cards.some(c => c.id === cardId)));
  const chapter = book?.chapters.find(ch => ch.cards.some(c => c.id === cardId));
  const item = chapter?.cards.find(c => c.id === cardId);
  if (!book || !chapter || !item) {
    state.showToast('这节内容已变化，请重新选择。', 'warning');
    return null;
  }
  try {
    state.setVoiceMode('doc_quiz');
    state.selectKnowledge(item.id);
    await state.selectDialogueBookTarget({
      bookId: book.id, bookTitle: book.title, chapterId: chapter.chapterId,
      chapterTitle: chapter.chapterTitle, cardId: item.id,
    }, 'section_only', {
      boundPassage: null,
      preferredScenario: scenario ?? pickReadingExercise('recall', item.dimension, state.recentDialogueScenarioIds),
    });
    return { pathname: '/(tabs)' as const, params: { channel: 'voice', fresh: String(Date.now()) } };
  } catch {
    state.showToast('无法打开本节，请返回书架重试。', 'error');
    return null;
  }
}
