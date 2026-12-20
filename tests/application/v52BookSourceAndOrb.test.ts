import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import {
  createBookSourceUseCases,
  findAlreadyImportedBookId,
  findBookImportStatus,
} from '../../src/application/bookSourceUseCases';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  KnowledgeItem,
} from '../../src/domain/types';
import {
  computeSha256Hex,
  LocalBookSourceStore,
  type BookSourceFetchLike,
} from '../../src/infrastructure/bookSource';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';

// Mock React Native & SVG shells so pure VoiceOrb state/motion helpers run directly in Node Vitest
vi.mock('react-native', () => ({
  Animated: {
    Value: class {},
    View: 'Animated.View',
    loop: vi.fn(),
    sequence: vi.fn(),
    timing: vi.fn(),
    multiply: vi.fn(),
  },
  Easing: {
    linear: (v: number) => v,
    sin: (v: number) => v,
    quad: (v: number) => v,
    inOut: (fn: (v: number) => number) => fn,
    out: (fn: (v: number) => number) => fn,
  },
  Platform: { OS: 'web' },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(s: T): T => s,
    absoluteFill: {},
  },
  Text: 'Text',
  View: 'View',
}));

vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Circle: 'Circle',
  Defs: 'Defs',
  Ellipse: 'Ellipse',
  Line: 'Line',
  RadialGradient: 'RadialGradient',
  Stop: 'Stop',
}));

vi.mock('../../src/components/Icons', () => ({
  CheckIcon: 'CheckIcon',
  MicIcon: 'MicIcon',
  MicOffIcon: 'MicOffIcon',
}));

vi.mock('../../src/components/ScreenShell', () => ({
  useReduceMotion: (explicit?: boolean) => Boolean(explicit),
}));

import {
  resolveVoiceOrbMotionProfile,
  resolveVoiceOrbVisualMode,
  VOICE_ORB_PALETTES,
  type VoiceOrbState,
  type VoiceOrbVisualMode,
} from '../../src/components/VoiceOrb';

const FIXED_ISO = '2026-12-18T12:00:00.000Z';

function makeKnowledgeItem(
  overrides: Partial<KnowledgeItem> = {},
): KnowledgeItem {
  return {
    id: 'kb-item-1',
    title: '默认章节',
    dimension: 'empathy',
    source: 'user',
    sourceLabel: '导入文档 · 非暴力沟通.md',
    summary: '摘要',
    coreMechanism: '机制',
    commonPitfall: '误区',
    mantra: '口诀',
    exampleDialogue: '示例对话',
    userNote: '',
    mastery: 'new',
    nextReviewAt: null,
    reviewCount: 0,
    bookmarked: false,
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
    ...overrides,
  };
}

const CATALOG_NVC_BOOK: BookSourceBookItem = {
  id: 'src-book-144',
  code: '144',
  title: '非暴力沟通',
  author: '马歇尔·卢森堡',
  categoryId: 'cat-empathy',
  dimension: 'empathy',
  format: 'epub',
  path: '144-nvc.epub',
  sizeBytes: 512_000,
  sha256: 'a'.repeat(64),
};

describe('v5.2 Wave 1B — 同名自建笔记隔离不遮蔽书城原书（P1-4）', () => {
  it('1. 用户自建同名个人笔记（非暴力沟通.md）绝不冒充书城已下载原书，而是归入 matchedPersonalBookId', () => {
    const items: KnowledgeItem[] = [
      makeKnowledgeItem({
        id: 'kb-builtin-nvc',
        source: 'builtin',
        sourceLabel: '内置精华 · 非暴力沟通',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        bookAuthor: '晴语原创精读',
      }),
      makeKnowledgeItem({
        id: 'kb-personal-nvc-ch1',
        source: 'user',
        sourceLabel: '导入文档 · 非暴力沟通.md',
        sourceGroupId: 'doc-group-1',
        bookId: 'book-user-doc-group-1',
        bookTitle: '非暴力沟通',
        bookAuthor: '我的导入',
        contentHash: 'f'.repeat(64),
      }),
      makeKnowledgeItem({
        id: 'kb-personal-nvc-ch2',
        source: 'user',
        sourceLabel: '导入文档 · 非暴力沟通.md',
        sourceGroupId: 'doc-group-1',
        bookId: 'book-user-doc-group-1',
        bookTitle: '非暴力沟通',
        bookAuthor: '马歇尔·卢森堡',
        contentHash: 'e'.repeat(64),
      }),
    ];

    const status = findBookImportStatus(
      items,
      CATALOG_NVC_BOOK,
      'booksrc-default-env',
    );

    expect(status).toEqual({
      importedBookId: null,
      matchedPersonalBookId: 'book-user-doc-group-1',
      matchedBuiltinBookId: 'book-nvc',
    });
    expect(
      findAlreadyImportedBookId(items, CATALOG_NVC_BOOK, 'booksrc-default-env'),
    ).toBeNull();
  });

  it('2. 真正通过书源规范 ID 导入原书时，精准返回 importedBookId 且不误判为个人笔记', () => {
    const canonicalId = 'booksource:booksrc-default-env:src-book-144';
    const items: KnowledgeItem[] = [
      makeKnowledgeItem({
        id: 'kb-source-nvc-1',
        source: 'user',
        sourceLabel: '书源 · 非暴力沟通',
        sourceGroupId: 'doc-group-src-144',
        bookId: canonicalId,
        bookTitle: '非暴力沟通',
        bookAuthor: '马歇尔·卢森堡',
      }),
    ];

    const status = findBookImportStatus(
      items,
      CATALOG_NVC_BOOK,
      'booksrc-default-env',
    );

    expect(status).toEqual({
      importedBookId: canonicalId,
      matchedPersonalBookId: null,
      matchedBuiltinBookId: null,
    });
    expect(
      findAlreadyImportedBookId(items, CATALOG_NVC_BOOK, 'booksrc-default-env'),
    ).toBe(canonicalId);
  });

  it('3. 支持无 sourceId 简写 booksource:<book.id>、SHA-256 哈希以及显式书源 provenance 强证据匹配，且不串书', () => {
    // 3a) booksource:<book.id>
    const shortCanonicalItems: KnowledgeItem[] = [
      makeKnowledgeItem({
        id: 'kb-short-canonical',
        source: 'user',
        sourceLabel: '书源 · 非暴力沟通',
        bookId: 'booksource:src-book-144',
        bookTitle: '非暴力沟通',
      }),
    ];
    expect(
      findBookImportStatus(
        shortCanonicalItems,
        CATALOG_NVC_BOOK,
        'booksrc-default-env',
      ),
    ).toEqual({
      importedBookId: 'booksource:src-book-144',
      matchedPersonalBookId: null,
      matchedBuiltinBookId: null,
    });

    // 3b) 文件 SHA-256 哈希匹配
    const hashMatchedItems: KnowledgeItem[] = [
      makeKnowledgeItem({
        id: 'kb-hash-match',
        source: 'user',
        sourceLabel: '本地导入 · 144.epub',
        bookId: 'book-user-sha-match',
        bookTitle: '重命名后的非暴力沟通',
        contentHash: 'A'.repeat(64),
      }),
    ];
    expect(
      findBookImportStatus(
        hashMatchedItems,
        CATALOG_NVC_BOOK,
        'booksrc-default-env',
      ),
    ).toEqual({
      importedBookId: 'book-user-sha-match',
      matchedPersonalBookId: null,
      matchedBuiltinBookId: null,
    });

    // 3c) 显式书源 provenance（sourceLabel 来自书源 + 同书名同作者）
    const explicitProvenanceItems: KnowledgeItem[] = [
      makeKnowledgeItem({
        id: 'kb-source-label-match',
        source: 'user',
        sourceLabel: '书源 · 非暴力沟通',
        bookId: 'book-user-legacy-source-import',
        bookTitle: '《非暴力沟通》',
        bookAuthor: '马歇尔·卢森堡',
      }),
    ];
    expect(
      findBookImportStatus(
        explicitProvenanceItems,
        CATALOG_NVC_BOOK,
        'booksrc-default-env',
      ),
    ).toEqual({
      importedBookId: 'book-user-legacy-source-import',
      matchedPersonalBookId: null,
      matchedBuiltinBookId: null,
    });

    // 3d) 同书源另一本不同 ID 的书，不跨书误判为当前书，也不归入个人笔记
    const otherBookSameSource: KnowledgeItem[] = [
      makeKnowledgeItem({
        id: 'kb-other-book',
        source: 'user',
        sourceLabel: '书源 · 非暴力沟通',
        bookId: 'booksource:booksrc-default-env:src-book-999',
        bookTitle: '非暴力沟通',
        bookAuthor: '马歇尔·卢森堡',
      }),
    ];
    expect(
      findBookImportStatus(
        otherBookSameSource,
        CATALOG_NVC_BOOK,
        'booksrc-default-env',
      ),
    ).toEqual({
      importedBookId: null,
      matchedPersonalBookId: null,
      matchedBuiltinBookId: null,
    });
  });

  it('4. 内置精读 + 个人笔记 + 尚未下载/已下载书城原书共存时，三个字段严格隔离互不混淆', () => {
    const builtinItem = makeKnowledgeItem({
      id: 'kb-builtin-nvc',
      source: 'builtin',
      sourceLabel: '内置精华 · 非暴力沟通',
      bookId: 'book-nvc',
      bookTitle: '非暴力沟通',
      bookAuthor: '晴语原创精读',
    });
    const personalNoteItem = makeKnowledgeItem({
      id: 'kb-personal-nvc',
      source: 'user',
      sourceLabel: '我的笔记 · 非暴力沟通.md',
      sourceGroupId: 'doc-group-personal-1',
      bookId: 'book-user-doc-group-1',
      bookTitle: '非暴力沟通',
      bookAuthor: '我的导入',
    });
    const canonicalSourceBookId = 'booksource:booksrc-default-env:src-book-144';
    const sourceBookItem = makeKnowledgeItem({
      id: 'kb-source-nvc',
      source: 'user',
      sourceLabel: '书源 · 非暴力沟通',
      sourceGroupId: 'doc-group-source-144',
      bookId: canonicalSourceBookId,
      bookTitle: '非暴力沟通',
      bookAuthor: '马歇尔·卢森堡',
    });

    // 尚未下载书城原书：importedBookId 必为 null
    expect(
      findBookImportStatus(
        [builtinItem, personalNoteItem],
        CATALOG_NVC_BOOK,
        'booksrc-default-env',
      ),
    ).toEqual({
      importedBookId: null,
      matchedPersonalBookId: 'book-user-doc-group-1',
      matchedBuiltinBookId: 'book-nvc',
    });

    // 下载书城原书后：三者各自独立返回，绝不互串
    expect(
      findBookImportStatus(
        [builtinItem, personalNoteItem, sourceBookItem],
        CATALOG_NVC_BOOK,
        'booksrc-default-env',
      ),
    ).toEqual({
      importedBookId: canonicalSourceBookId,
      matchedPersonalBookId: 'book-user-doc-group-1',
      matchedBuiltinBookId: 'book-nvc',
    });
  });

  it('5. downloadBookForPreview 在存在同名个人笔记时不误判 alreadyImportedBookId，并透出 matchedPersonalBookId', async () => {
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();

    try {
      await repository.knowledgeRepo.upsertItem(
        makeKnowledgeItem({
          id: 'kb-builtin-nvc-preview',
          source: 'builtin',
          sourceLabel: '内置精华 · 非暴力沟通',
          bookId: 'book-nvc',
          bookTitle: '非暴力沟通',
          bookAuthor: '晴语原创精读',
        }),
      );
      await repository.knowledgeRepo.upsertItem(
        makeKnowledgeItem({
          id: 'kb-personal-nvc-preview',
          source: 'user',
          sourceLabel: '导入文档 · 非暴力沟通.md',
          sourceGroupId: 'doc-group-1',
          bookId: 'book-user-doc-group-1',
          bookTitle: '非暴力沟通',
          bookAuthor: '我的导入',
          contentHash: '9'.repeat(64),
        }),
      );

      const mdBytes = new TextEncoder().encode(
        '# 第一章 让爱融入生活\n\n完整书城原书正文内容，验证同名个人笔记不阻挡下载。',
      );
      const sha256 = await computeSha256Hex(mdBytes);
      const book: BookSourceBookItem = {
        ...CATALOG_NVC_BOOK,
        format: 'md',
        path: '144-nvc.md',
        sizeBytes: mdBytes.byteLength,
        sha256,
      };
      const catalog: BookSourceCatalog = {
        schemaVersion: 1,
        sourceName: '私有书库',
        updatedAt: FIXED_ISO,
        basePath: './books/',
        categories: [
          { id: 'cat-empathy', label: '共情情商', dimension: 'empathy' },
        ],
        books: [book],
      };

      const fetchImpl: BookSourceFetchLike = async (url) => {
        if (url === 'https://books.example.com/books/144-nvc.md') {
          return new Response(mdBytes, {
            status: 200,
            headers: {
              'content-type': 'text/markdown',
              'content-length': String(mdBytes.byteLength),
            },
          });
        }
        return new Response('Not Found', { status: 404 });
      };

      const store = new LocalBookSourceStore({
        storage: createMemoryKeyValueStorage(),
      });
      const useCases = createBookSourceUseCases({
        store,
        secretStore: new MemorySecretStore(),
        repository,
        fetchImpl,
      });

      await useCases.saveBookSource({
        id: 'booksrc-default-env',
        name: '私有书库',
        catalogUrl: 'https://books.example.com/catalog.json',
        authType: 'none',
      });

      const result = await useCases.downloadBookForPreview({
        sourceId: 'booksrc-default-env',
        book,
        catalog,
      });

      expect(result.alreadyImportedBookId).toBeNull();
      expect(result.matchedPersonalBookId).toBe('book-user-doc-group-1');
      expect(result.matchedBuiltinBookId).toBe('book-nvc');
      expect(result.sha256).toBe(sha256);
    } finally {
      await repository.close();
    }
  });
});

describe('v5.2 Wave 1B — VoiceOrb 4 态动效与减动效状态解析', () => {
  it('1. resolveVoiceOrbVisualMode 精准映射全部状态并保持 100% 向后兼容', () => {
    const cases: Array<[VoiceOrbState, boolean | undefined, VoiceOrbVisualMode]> = [
      ['idle', false, 'idle'],
      ['listening', false, 'listening'],
      ['recording', false, 'listening'],
      ['active', false, 'listening'],
      ['connecting', false, 'connecting'],
      ['thinking', false, 'thinking'],
      ['speaking', false, 'speaking'],
      ['paused', false, 'paused'],
      ['muted', false, 'muted'],
      ['reviewed', false, 'reviewed'],
      // paused 属性优先级最高
      ['speaking', true, 'paused'],
      ['thinking', true, 'paused'],
      ['listening', true, 'paused'],
      ['idle', true, 'paused'],
    ];

    for (const [state, paused, expected] of cases) {
      expect(resolveVoiceOrbVisualMode(state, paused)).toBe(expected);
    }
  });

  it('2. 正常动效模式下，idle / listening / thinking / speaking 四态动效策略清晰分层', () => {
    const idle = resolveVoiceOrbMotionProfile('idle', false);
    expect(idle).toMatchObject({
      animateBreath: true,
      animateWaves: false,
      animateRipple: false,
      animateOrbit: false,
      animateThinkingDots: false,
      audioReactive: false,
      showStaticReducedBadge: false,
    });

    const listening = resolveVoiceOrbMotionProfile('listening', false);
    expect(listening).toMatchObject({
      animateBreath: true,
      animateWaves: true,
      animateRipple: true,
      animateOrbit: true,
      animateThinkingDots: false,
      audioReactive: true,
      showStaticReducedBadge: false,
    });

    const thinking = resolveVoiceOrbMotionProfile('thinking', false);
    expect(thinking).toMatchObject({
      animateBreath: true,
      animateWaves: false,
      animateRipple: true,
      animateOrbit: true,
      animateThinkingDots: true,
      audioReactive: false,
      showStaticReducedBadge: false,
    });

    const speaking = resolveVoiceOrbMotionProfile('speaking', false);
    expect(speaking).toMatchObject({
      animateBreath: true,
      animateWaves: true,
      animateRipple: true,
      animateOrbit: true,
      animateThinkingDots: false,
      audioReactive: false,
      showStaticReducedBadge: false,
    });

    // 静态辅助态（paused / muted / reviewed）不启动循环动效
    for (const staticMode of ['paused', 'muted', 'reviewed'] as const) {
      const profile = resolveVoiceOrbMotionProfile(staticMode, false);
      expect(profile.animateBreath).toBe(false);
      expect(profile.animateWaves).toBe(false);
      expect(profile.animateRipple).toBe(false);
      expect(profile.animateOrbit).toBe(false);
    }
  });

  it('3. reduceMotion 开启时，全部循环动画彻底停止并启用静态视觉角标区分四态', () => {
    const allModes: VoiceOrbVisualMode[] = [
      'idle',
      'listening',
      'connecting',
      'thinking',
      'speaking',
      'paused',
      'muted',
      'reviewed',
    ];

    for (const mode of allModes) {
      const reduced = resolveVoiceOrbMotionProfile(mode, true);
      expect(reduced).toEqual({
        mode,
        animateBreath: false,
        animateWaves: false,
        animateRipple: false,
        animateOrbit: false,
        animateThinkingDots: false,
        audioReactive: false,
        breathDurationMs: 0,
        showStaticReducedBadge: true,
      });
    }
  });

  it('4. 四大核心状态色板与无障碍/状态文案清晰可区分（松木青/暖琥珀/暖橙）', () => {
    const coreModes: VoiceOrbVisualMode[] = [
      'idle',
      'listening',
      'thinking',
      'speaking',
    ];
    const labels = new Set(
      coreModes.map((m) => VOICE_ORB_PALETTES[m].defaultStatusLabel),
    );
    const a11yLabels = new Set(
      coreModes.map((m) => VOICE_ORB_PALETTES[m].accessibilityLabel),
    );
    const coreBottoms = new Set(
      coreModes.map((m) => VOICE_ORB_PALETTES[m].coreBottom),
    );

    expect(labels.size).toBe(4);
    expect(a11yLabels.size).toBe(4);
    expect(coreBottoms.size).toBe(4);
    // thinking 与 connecting 拥有独立色板与视觉层次
    expect(VOICE_ORB_PALETTES.thinking.coreBottom).not.toBe(
      VOICE_ORB_PALETTES.connecting.coreBottom,
    );
    expect(VOICE_ORB_PALETTES.thinking.ripplePrimary).not.toBe(
      VOICE_ORB_PALETTES.thinking.rippleSecondary,
    );
    expect(VOICE_ORB_PALETTES.speaking.ripplePrimary).not.toBe(
      VOICE_ORB_PALETTES.speaking.rippleSecondary,
    );
  });
});
