import { describe, expect, it } from 'vitest';
import {
  computeRoleplayXp,
  extractSentenceBoundarySnippet,
  isMeaningfulUtterance,
  normalizeUtteranceForMatch,
  validateRewriteOriginals,
  type RoleplayRewrite,
} from '../../src/domain';

describe('coachEngine', () => {
  describe('normalizeUtteranceForMatch & validateRewriteOriginals', () => {
    it('accepts exact matches, outer quotes, whitespace variance, full/half-width punctuation, and contiguous substrings', () => {
      const userMessages = [
        '嗯，我就是想问问你平时周末干嘛？平时喜欢去咖啡馆吗？',
        '  其实昨晚你没回消息   我有点担心  ',
      ];

      const rewrites: RoleplayRewrite[] = [
        {
          original: '“你平时周末干嘛?”',
          improved: '看你很懂手冲，周末是不是常去找安静的小店？',
          reason: '用观察替代查户口式提问',
        },
        {
          original: '「其实昨晚你没回消息 我有点担心」',
          improved: '昨晚没等到消息我有点惦记，忙完报个平安就好。',
          reason: '降低压力感并表达温和期待',
        },
      ];

      expect(normalizeUtteranceForMatch('  “你好   世界！”  ')).toBe('你好 世界!');
      const res = validateRewriteOriginals(rewrites, userMessages);
      expect(res.valid).toBe(true);
      expect(res.validRewrites).toHaveLength(2);
      expect(res.invalidRewrites).toHaveLength(0);
      expect(res.invalidIndices).toEqual([]);
    });

    it('intercepts fabricated original sentences not spoken by the user', () => {
      const userMessages = ['今天天气真好，适合出去走走。'];
      const rewrites: RoleplayRewrite[] = [
        {
          original: '今天天气真好',
          improved: '今天阳光好舒服，特别适合去公园转一圈。',
          reason: '增加画面感',
        },
        {
          original: '你为什么一直不回我微信？',
          improved: '等你忙完随时回我就好。',
          reason: 'AI 凭空虚构了用户从未说过的原句',
        },
      ];

      const res = validateRewriteOriginals(rewrites, userMessages);
      expect(res.valid).toBe(false);
      expect(res.validRewrites).toHaveLength(1);
      expect(res.invalidRewrites).toHaveLength(1);
      expect(res.invalidIndices).toEqual([1]);
    });

    it('rejects rewrites when userMessages is empty or original normalizes to empty', () => {
      const res = validateRewriteOriginals(
        [{ original: '“  ”', improved: '示例', reason: '测试' }],
        ['正常用户发言']
      );
      expect(res.valid).toBe(false);
      expect(res.invalidIndices).toEqual([0]);

      const emptyUserRes = validateRewriteOriginals(
        [{ original: '你好', improved: '你好呀', reason: '测试' }],
        []
      );
      expect(emptyUserRes.valid).toBe(false);
    });
  });

  describe('computeRoleplayXp', () => {
    it('computes empathy = empathy + boundary and expression = clarity + relaxation (4/3/5/4 -> 8/8)', () => {
      expect(
        computeRoleplayXp({
          scores: { empathy: 4, relaxation: 3, clarity: 5, boundary: 4 },
        })
      ).toEqual({
        empathy: 8,
        expression: 8,
      });

      expect(
        computeRoleplayXp({
          scores: { empathy: 1, relaxation: 1, clarity: 1, boundary: 1 },
        })
      ).toEqual({
        empathy: 2,
        expression: 2,
      });

      expect(
        computeRoleplayXp({
          scores: { empathy: 5, relaxation: 5, clarity: 5, boundary: 5 },
        })
      ).toEqual({
        empathy: 10,
        expression: 10,
      });
    });

    it('rejects out-of-range or non-integer scores', () => {
      expect(() =>
        computeRoleplayXp({
          scores: { empathy: 6, relaxation: 3, clarity: 4, boundary: 4 },
        })
      ).toThrow();
      expect(() =>
        computeRoleplayXp({
          scores: { empathy: 3.5, relaxation: 3, clarity: 4, boundary: 4 },
        })
      ).toThrow();
    });
  });

  describe('isMeaningfulUtterance', () => {
    it('rejects empty, whitespace, pure punctuation, emojis, and single-character fillers', () => {
      const invalidInputs = [
        '',
        '   ',
        '\n\t  ',
        '。',
        '...',
        '。。。',
        '？',
        '！？，。、；：“”‘’（）【】《》—…·~',
        '嗯',
        '嗯。',
        '。嗯？',
        'a',
        'a.',
        '1',
        '😀😀',
        '——',
      ];
      for (const sample of invalidInputs) {
        expect(isMeaningfulUtterance(sample)).toBe(false);
      }
    });

    it('accepts utterances with at least 2 Chinese characters or alphanumerics after stripping punctuation', () => {
      const validInputs = [
        '你好',
        'hi',
        'ok',
        'hello',
        '嗯，好',
        '30页',
        'A1',
        '  你！好？ ',
        '听起来你这周确实挺累的。',
      ];
      for (const sample of validInputs) {
        expect(isMeaningfulUtterance(sample)).toBe(true);
      }
    });
  });

  describe('extractSentenceBoundarySnippet', () => {
    it('extracts complete sentence boundary excerpts <= 440 chars that remain valid substrings for validateRewriteOriginals', () => {
      const sentence =
        '我理解你这周连着加班真的很消耗精力，先不用急着回我消息。';
      // 18 sentences * 28 chars = 504 chars
      const longMessage = sentence.repeat(18);
      expect(longMessage.length).toBe(504);

      const excerpt = extractSentenceBoundarySnippet(longMessage, 440, {
        appendEllipsis: false,
      });
      expect(excerpt.length).toBeLessThanOrEqual(440);
      expect(excerpt.length).toBeGreaterThan(200);
      expect(excerpt.endsWith('。')).toBe(true);
      expect(longMessage.includes(excerpt)).toBe(true);

      const validation = validateRewriteOriginals(
        [
          {
            original: excerpt,
            improved: '改写示例',
            reason: '验证截断原句依然通过来源校验',
          },
        ],
        [longMessage]
      );
      expect(validation.valid).toBe(true);
      expect(validation.validRewrites).toHaveLength(1);
    });

    it('handles 504-char punctuation-free text safely without exceeding maxLength', () => {
      const noPunctuation = '今天聊得很放松慢慢来就好'.repeat(42);
      expect(noPunctuation.length).toBe(504);

      const originalSnippet = extractSentenceBoundarySnippet(
        noPunctuation,
        440,
        { appendEllipsis: false }
      );
      expect(originalSnippet.length).toBe(440);
      expect(noPunctuation.includes(originalSnippet)).toBe(true);

      const improvedSnippet = extractSentenceBoundarySnippet(
        noPunctuation,
        460,
        { appendEllipsis: true }
      );
      expect(improvedSnippet.length).toBeLessThanOrEqual(460);
      expect(improvedSnippet.endsWith('…')).toBe(true);
    });
  });
});
