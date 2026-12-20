import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../../src/content/scenarios';
import {
  advanceScenario,
  buildScenarioConversationHistory,
  computeScenarioReward,
  getCurrentScenarioNode,
  replayScenarioPack,
  validateScenarioPack,
  type ScenarioPack,
} from '../../src/domain';

function buildMultiBranchPack(): ScenarioPack {
  return {
    id: 'sc-empathy-1',
    dimension: 'empathy',
    title: '朋友临时爽约',
    subtitle: '表达情绪同时保持边界与温度',
    estimatedMinutes: 3,
    context: '约好周末吃晚饭，朋友提前两小时发消息说加班来不了了。',
    startNodeId: 'n1',
    baseXp: 15,
    nodes: [
      {
        id: 'n1',
        speaker: '朋友',
        prompt: '不好意思啊，临时被拉去改方案，今晚实在赶不过去了……',
        options: [
          {
            id: 'a1',
            label: '没事辛苦啦！我也刚好有点期待今晚，等你忙完我们改天再约。',
            quality: 'optimal',
            otherPartyFeeling: '既感受到你的期待，又没有被指责的愧疚感',
            psychologyPrinciple: '先接住现实再表达期待',
            betterExample: '表达很自然，既有温度又有松弛感',
            xpReward: 10,
            nextNodeId: 'n2',
          },
          {
            id: 'a2',
            label: '行吧，每次都这样。',
            quality: 'risky',
            otherPartyFeeling: '感到被贴标签指责，容易进入防御状态',
            psychologyPrinciple: '泛化指责会激起防御',
            betterExample: '用具体感受替代「每次都这样」',
            xpReward: 3,
            nextNodeId: null,
          },
        ],
      },
      {
        id: 'n2',
        speaker: '朋友',
        prompt: '真的太抱歉了，那下周三晚上我请你喝那家手冲？',
        options: [
          {
            id: 'b1',
            label: '好呀，下周三我先留出来，你今晚别熬太晚。',
            quality: 'optimal',
            otherPartyFeeling: '觉得被照顾且约定清晰落地',
            psychologyPrinciple: '具体确认 + 轻关怀收尾',
            betterExample: '清晰敲定时间并关心对方状态',
            xpReward: 8,
            nextNodeId: null,
          },
          {
            id: 'b2',
            label: '再说吧看情况。',
            quality: 'good',
            otherPartyFeeling: '不确定你是不是还在生气',
            psychologyPrinciple: '模糊回应容易制造揣测',
            betterExample: '直接给出可确认或暂缓的温和答复',
            xpReward: 4,
            nextNodeId: null,
          },
        ],
      },
    ],
  };
}

describe('curriculumEngine', () => {
  describe('validateScenarioPack', () => {
    it('passes for a valid multi-branch scenario pack', () => {
      const result = validateScenarioPack(buildMultiBranchPack());
      expect(result).toEqual({ valid: true, errors: [] });
    });

    it('rejects dead links, orphan unreachable nodes, inescapable cycles, and non-positive xpReward', () => {
      // Dead link
      const deadLink = buildMultiBranchPack();
      deadLink.nodes[0]!.options[0]!.nextNodeId = 'n-missing';
      expect(validateScenarioPack(deadLink).valid).toBe(false);

      // Orphan node not reachable from startNodeId
      const orphan = buildMultiBranchPack();
      orphan.nodes.push({
        id: 'n-orphan',
        speaker: '路人',
        prompt: '孤立节点',
        options: [
          {
            id: 'o1',
            label: '选项 1',
            quality: 'good',
            otherPartyFeeling: '正常',
            psychologyPrinciple: '原则',
            betterExample: '示例',
            xpReward: 5,
            nextNodeId: null,
          },
          {
            id: 'o2',
            label: '选项 2',
            quality: 'good',
            otherPartyFeeling: '正常',
            psychologyPrinciple: '原则',
            betterExample: '示例',
            xpReward: 5,
            nextNodeId: null,
          },
        ],
      });
      const orphanRes = validateScenarioPack(orphan);
      expect(orphanRes.valid).toBe(false);
      expect(orphanRes.errors.some((e) => e.includes('孤立节点'))).toBe(true);

      // Inescapable cycle trap (n2 loops back to n2 on both options, even though n1 has an exit)
      const trap = buildMultiBranchPack();
      trap.nodes[1]!.options[0]!.nextNodeId = 'n2';
      trap.nodes[1]!.options[1]!.nextNodeId = 'n2';
      const trapRes = validateScenarioPack(trap);
      expect(trapRes.valid).toBe(false);
      expect(trapRes.errors.some((e) => e.includes('无法到达任何终点'))).toBe(
        true
      );

      // xpReward <= 0
      const zeroXp = buildMultiBranchPack();
      zeroXp.nodes[0]!.options[0]!.xpReward = 0;
      expect(validateScenarioPack(zeroXp).valid).toBe(false);
    });
  });

  describe('advanceScenario & getCurrentScenarioNode', () => {
    it('advances step by step, returns feedback card, and detects completion', () => {
      const pack = buildMultiBranchPack();

      const step1 = advanceScenario(pack, [], 'a1');
      expect(step1.completed).toBe(false);
      expect(step1.nextNodeId).toBe('n2');
      expect(step1.nextNode?.id).toBe('n2');
      expect(step1.nextChoicePath).toEqual(['n1:a1']);
      expect(step1.feedback.psychologyPrinciple).toBe('先接住现实再表达期待');

      // Resume from saved choicePath
      const resumed = getCurrentScenarioNode(pack, step1.nextChoicePath);
      expect(resumed.completed).toBe(false);
      expect(resumed.currentNode?.id).toBe('n2');

      const step2 = advanceScenario(pack, step1.nextChoicePath, 'b1');
      expect(step2.completed).toBe(true);
      expect(step2.nextNode).toBeNull();
      expect(step2.nextChoicePath).toEqual(['n1:a1', 'n2:b1']);

      // Advancing past completion throws
      expect(() =>
        advanceScenario(pack, step2.nextChoicePath, 'b1')
      ).toThrow();
    });

    it('rejects unknown optionId', () => {
      const pack = buildMultiBranchPack();
      expect(() => advanceScenario(pack, [], 'nonexistent')).toThrow();
    });
  });

  describe('computeScenarioReward', () => {
    it('awards full base XP on first completion and max(1, floor(base * 0.3)) on repeat', () => {
      const pack = buildMultiBranchPack();

      // Path n1:a1 (10) + n2:b1 (8) => base = 18
      expect(computeScenarioReward(pack, ['n1:a1', 'n2:b1'], 0)).toEqual({
        dimension: 'empathy',
        baseXp: 18,
        awardedXp: 18,
        isFirstCompletion: true,
      });
      expect(computeScenarioReward(pack, ['n1:a1', 'n2:b1'], 1)).toEqual({
        dimension: 'empathy',
        baseXp: 18,
        awardedXp: 5, // floor(18 * 0.3) = 5
        isFirstCompletion: false,
      });

      // Short risky path n1:a2 (3) => repeat floor(3 * 0.3) = 0 -> clamped to 1
      expect(computeScenarioReward(pack, ['a2'], 2)).toEqual({
        dimension: 'empathy',
        baseXp: 3,
        awardedXp: 1,
        isFirstCompletion: false,
      });
    });

    it('throws when scenario path has not reached terminal node', () => {
      const pack = buildMultiBranchPack();
      expect(() => computeScenarioReward(pack, ['n1:a1'], 0)).toThrow();
    });
  });

  describe('buildScenarioConversationHistory & replayScenarioPack (v2.9 multi-round AI history)', () => {
    it('builds strictly alternating history with zero duplicate opening prompts across rounds 1, 2, and completion', () => {
      const pack = buildMultiBranchPack();

      // Round 1 (before choice): only start node prompt appears once
      const round1 = buildScenarioConversationHistory(pack, []);
      expect(round1).toHaveLength(1);
      expect(round1[0]).toMatchObject({
        role: 'assistant',
        nodeId: 'n1',
        content: `朋友：${pack.nodes[0]!.prompt}`,
      });

      // Round 2 (after n1:a1): carries round 1 prompt + user choice + round 2 prompt (strictly alternating, no duplicate n1)
      const round2 = buildScenarioConversationHistory(pack, ['n1:a1']);
      expect(round2.map((t) => t.role)).toEqual(['assistant', 'user', 'assistant']);
      expect(round2.filter((t) => t.nodeId === 'n1' && t.role === 'assistant')).toHaveLength(1);
      expect(round2[1]?.content).toBe(pack.nodes[0]!.options[0]!.label);
      expect(round2[2]?.nodeId).toBe('n2');

      // Round 2 with active selection before commit
      const round2Selected = buildScenarioConversationHistory(pack, ['n1:a1'], {
        currentSelectedOptionId: 'b1',
      });
      expect(round2Selected.map((t) => t.role)).toEqual([
        'assistant',
        'user',
        'assistant',
        'user',
      ]);
      expect(round2Selected[3]?.content).toBe(pack.nodes[1]!.options[0]!.label);

      // Completed path (n1:a1 -> n2:b1)
      const completedHistory = buildScenarioConversationHistory(pack, ['n1:a1', 'n2:b1']);
      expect(completedHistory.map((t) => t.role)).toEqual([
        'assistant',
        'user',
        'assistant',
        'user',
      ]);
      expect(
        completedHistory.filter((t) => t.nodeId === 'n1' && t.role === 'assistant')
      ).toHaveLength(1);
      expect(replayScenarioPack(pack, ['n1:a1', 'n2:b1']).steps).toHaveLength(2);
    });

    it('preserves every prior user choice with zero duplicate opening prompts across ALL 351+ post-round-1 states of all 12 builtin scenarios', () => {
      let postRound1StateCount = 0;

      for (const pack of SCENARIOS) {
        const nodeMap = new Map(pack.nodes.map((n) => [n.id, n]));
        const startNode = nodeMap.get(pack.startNodeId)!;
        const startPromptContent = `${startNode.speaker}：${startNode.prompt}`;

        const dfs = (
          nodeId: string,
          committedPath: string[],
          expectedLabels: string[]
        ): void => {
          const node = nodeMap.get(nodeId)!;
          for (const opt of node.options) {
            const nextPath = [...committedPath, `${node.id}:${opt.id}`];
            const nextLabels = [...expectedLabels, opt.label];
            postRound1StateCount += 1;

            const history = buildScenarioConversationHistory(pack, nextPath);

            // 1. 严格 assistant / user 交替，且首轮提问只出现 1 次
            for (let i = 0; i < history.length; i += 1) {
              expect(history[i]!.role).toBe(i % 2 === 0 ? 'assistant' : 'user');
            }
            const startPromptOccurrences = history.filter(
              (t) => t.role === 'assistant' && t.content === startPromptContent
            );
            expect(startPromptOccurrences).toHaveLength(1);

            // 2. 所有前序用户选择 100% 完整保留、顺序一致
            const userTurns = history.filter((t) => t.role === 'user');
            expect(userTurns.map((t) => t.content)).toEqual(nextLabels);

            // 3. 未终结状态额外携带当前待作答节点的唯一提问
            if (opt.nextNodeId !== null) {
              expect(history[history.length - 1]?.role).toBe('assistant');
              expect(history[history.length - 1]?.nodeId).toBe(opt.nextNodeId);
              dfs(opt.nextNodeId, nextPath, nextLabels);
            } else {
              expect(history[history.length - 1]?.role).toBe('user');
            }
          }
        };

        dfs(pack.startNodeId, [], []);
      }

      expect(postRound1StateCount).toBeGreaterThanOrEqual(351);
    });
  });
});
