import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it } from 'vitest';
import { createAppRuntime, resetAppRuntimeForTests, setAppRuntimeForTests } from '../../src/bootstrap';
import { pickReadingExercise } from '../../src/content/spokenExercises';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import { LocalEndpointConfigStore, MemorySecretStore, createMemoryKeyValueStorage } from '../../src/infrastructure/storage/secretStore';
import { DIALOGUE_RESUME_KEY, mostRecentBookCall, readDialogue, rememberDialogue } from '../../src/state/dialogueResume';
import { resetAppStoreForTests, setAppPreferencesStorageForTests, useAppStore } from '../../src/state/useAppStore';
import { seedSampleKnowledgeItems } from '../helpers/sampleBooks';

const state = useAppStore.getState;

async function open() {
  const storage = createMemoryKeyValueStorage();
  const runtime = createAppRuntime({
    platform: 'web', requireConnectedAI: true,
    repository: new IndexedDbRepository({ indexedDB: new IDBFactory(), dbName: 'resume' }),
    endpointConfigStore: new LocalEndpointConfigStore({storage}),
    secretStore: new MemorySecretStore(),
    defaultBookSource: null,
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(storage);
  await state().bootstrap();
  await seedSampleKnowledgeItems(runtime.repository);
  await state().refreshAll();
  return storage;
}

afterEach(async () => {
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

it('resumes only the newest real conversation with a surviving primary chapter', async () => {
  await open();
  const shelf = state().bookShelf;
  const book = shelf[2]!;
  const chapter = book.chapters.at(-1)!;
  const id = chapter.cards[0]!.id;
  const previous = shelf[1]!.chapters[0]!.cards[0]!.id;
  const call = (cardId: string, day: number) => ({
    loadedKnowledgeIds: [cardId], createdAt: new Date(day * 86400000).toISOString(),
    transcript: [{ role: 'user' as const, text: '为什么这样说？' }], status: 'pending_review' as const,
  });
  const ignored = [
    { ...call(previous, 4), transcript: [] }, { ...call(previous, 4), isDemo: true },
    { ...call(previous, 4), status: 'active' as const },
    { ...call('deleted', 4), loadedKnowledgeIds: ['deleted', previous] },
  ];
  expect(mostRecentBookCall(shelf, ignored)).toBeNull();
  expect(mostRecentBookCall(shelf, [...ignored, call(previous, 2), call(id, 3), call(previous, 1)]))
    .toMatchObject({ book: { id: book.id }, chapterId: chapter.chapterId, cardId: id });
});

it('reopens the chosen chapter and exercise with a fresh angle without storing the excerpt', async () => {
  const storage = await open();
  const book = state().bookShelf[2]!;
  const chapter = book.chapters.at(-1)!;
  const card = chapter.cards[0]!;
  const drill = pickReadingExercise('retell', book.dimension, []);
  const target = {
    bookId: book.id, bookTitle: book.title, chapterId: chapter.chapterId,
    chapterTitle: chapter.chapterTitle, cardId: card.id,
  };
  await state().selectDialogueBookTarget(target, 'section_only', {
    boundPassage: { ...target, localOnly: true, passage: '仅本机选段' },
    preferredScenario: drill,
  });
  expect(await readDialogue(storage)).toEqual({
    bookId: book.id, cardId: card.id, recent: [drill.id], scope: 'section_only',
  });
  const raw = await storage.getItem(DIALOGUE_RESUME_KEY);
  expect(raw).not.toContain('仅本机选段');
  expect(raw).not.toContain(book.title);
  resetAppStoreForTests();
  await state().bootstrap();
  expect(state().lastScopedBookTarget).toMatchObject(target);
  expect(state().activePracticePassage).toBeNull();
  expect(state().activeVoiceSessionId).toBeNull();
  expect(state().voiceMicActive).toBe(false);
  expect(state().activeDialogueScenario?.id).toMatch(/^reading-retell-/);
  expect(state().activeDialogueScenario?.id).not.toBe(drill.id);
  await state().setVoiceBookScope('all');
  expect((await readDialogue(storage))?.scope).toBe('section_only');
  expect(await state().resetLearningData()).toBe('cleared');
  expect(await readDialogue(storage)).toBeNull();
  resetAppStoreForTests();
  await state().bootstrap();
  expect(state().lastScopedBookTarget).toBeNull();
});

it('rejects mismatched book and section IDs even when both exist', async () => {
  const storage = await open();
  const [first, second] = state().bookShelf;
  await rememberDialogue(storage, {
    bookId: first!.id, cardId: second!.chapters[0]!.cards[0]!.id,
  }, 'book_only', ['sc-old']);
  resetAppStoreForTests();
  await state().bootstrap();
  expect(state().lastScopedBookTarget).toBeNull();
  expect(state().recentDialogueScenarioIds).toHaveLength(0);
  expect(await readDialogue(storage)).toBeNull();
});

it('serializes slower old writes with newer choices, bounds the history and clears it on reset', async () => {
  const storage = createMemoryKeyValueStorage();
  const setValue = storage.setItem;
  let proceed!: () => void;
  const blocked = new Promise<void>(resolve => { proceed = resolve; });
  storage.setItem = async (key, value) => {
    if (value.includes('first')) await blocked;
    await setValue(key, value);
  };
  const target = { bookId: 'book', cardId: 'first' };
  const first = rememberDialogue(storage, target, 'section_only', ['sc-good', '不存储自由文本']);
  const last = rememberDialogue(storage, { ...target, cardId: 'second' }, 'book_only',
    [...Array.from({ length: 30 }, (_, i) => 'sc-' + i), '无效']);
  proceed();
  await Promise.all([first, last]);
  const saved = await readDialogue(storage);
  expect(saved?.cardId).toBe('second');
  expect(saved?.scope).toBe('book_only');
  expect(saved?.recent).toHaveLength(20);
  expect(saved?.recent.at(-1)).toBe('sc-29');
  await rememberDialogue(storage, null, '', []);
  expect(await readDialogue(storage)).toBeNull();
});
