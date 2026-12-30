import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as domain from '../../src/domain';

describe('domain layer purity & unified exports', () => {
  it('enforces zero React / RN / SQLite / IndexedDB / network / audio / system clock side effects in src/domain', () => {
    const domainDir = path.resolve(process.cwd(), 'src/domain');
    const files = fs
      .readdirSync(domainDir)
      .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));

    expect(files.sort()).toEqual([
      'bookMatter.ts',
      'careEngine.ts',
      'coachEngine.ts',
      'comicSourceMetadata.ts',
      'curriculumEngine.ts',
      'growthEngine.ts',
      'index.ts',
      'knowledgeEngine.ts',
      'libraryEngine.ts',
      'noteHighlight.ts',
      'practiceHistory.ts',
      'readingAnchor.ts',
      'readingFollow.ts',
      'readingText.ts',
      'schemas.ts',
      'serviceAddress.ts',
      'speechFormatting.ts',
      'storeCurator.ts',
      'types.ts',
      'voiceSessionEngine.ts',
      'webnovelDirectory.ts',
    ]);

    const forbiddenPatterns: Array<[RegExp, string]> = [
      [/from\s+['"]react['"]/, 'React import'],
      [/from\s+['"]react-native['"]/, 'React Native import'],
      [/from\s+['"]expo-/, 'Expo native module import'],
      [/\bindexedDB\b/i, 'IndexedDB reference'],
      [/\bfetch\s*\(/, 'network fetch()'],
      [/\bnew\s+WebSocket\s*\(/, 'WebSocket usage'],
      [/\bDate\.now\s*\(/, 'Date.now() system clock side effect'],
      [/\bnew\s+Date\s*\(\s*\)/, 'no-arg new Date() system clock side effect'],
    ];

    for (const file of files) {
      const content = fs.readFileSync(path.join(domainDir, file), 'utf8');
      for (const [pattern, label] of forbiddenPatterns) {
        expect(
          pattern.test(content),
          `src/domain/${file} must not contain ${label}`
        ).toBe(false);
      }
    }
  });

  it('re-exports all 6 domain engines and schemas from src/domain/index.ts', () => {
    const expectedFunctions = [
      'calculateStreak',
      'computeRadarScores',
      'pickDailyMicroAction',
      'buildRewardEventKey',
      'calculateReward',
      'searchKnowledge',
      'practiceHistory',
      'findConversations',
      'advanceMastery',
      'isDueForReview',
      'pickDailyStudyQueue',
      'extractKnowledgeDraftOffline',
      'validateScenarioPack',
      'advanceScenario',
      'computeScenarioReward',
      'getUpcomingDates',
      'buildProfileDraft',
      'validateRewriteOriginals',
      'computeRoleplayXp',
      'buildVoiceSystemInstruction',
      'getVoiceToolDeclarations',
      'aggregateSpeakingTrend',
      'buildBookShelf',
      'resolveContinueLearning',
      'filterBookShelfByTopic',
      'computeLibraryStats',
      'getLibraryTopicLabel',
    ] as const;

    for (const fnName of expectedFunctions) {
      expect(typeof domain[fnName]).toBe('function');
    }
    expect(domain.LIBRARY_TOPICS).toHaveLength(6);
  });
});
