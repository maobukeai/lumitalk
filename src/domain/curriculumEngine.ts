/**
 * 晴语（LumiTalk）v2.0 多分支情景闯关状态机与奖惩引擎
 * 纯 TypeScript，零 React / SQLite / 网络 / 系统时钟副作用。
 */

import { REWARD_XP_CONSTANTS } from './growthEngine';
import { ScenarioPackSchema } from './schemas';
import type {
  Dimension,
  ScenarioNode,
  ScenarioOption,
  ScenarioOptionQuality,
  ScenarioPack,
} from './types';

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

export interface ScenarioValidationResult {
  valid: boolean;
  errors: string[];
}

export interface ScenarioFeedbackCard {
  nodeId: string;
  optionId: string;
  label: string;
  quality: ScenarioOptionQuality;
  otherPartyFeeling: string;
  psychologyPrinciple: string;
  betterExample: string;
  xpReward: number;
}

export interface ScenarioPlaybackState {
  currentNode: ScenarioNode | null;
  completed: boolean;
  selectedOptions: ScenarioOption[];
  normalizedChoicePath: string[];
}

export interface ScenarioReplayStep {
  node: ScenarioNode;
  selectedOption: ScenarioOption;
  stepKey: string;
}

export interface ScenarioReplayResult extends ScenarioPlaybackState {
  steps: ScenarioReplayStep[];
}

export interface ScenarioConversationTurn {
  turnId: string;
  role: 'assistant' | 'user';
  content: string;
  nodeId: string;
  speaker?: string;
  optionId?: string;
}

export interface BuildScenarioConversationHistoryOptions {
  /** 可选：当前待提交节点上用户已选中的选项 ID（支持 `"optionId"` 或 `"nodeId:optionId"`） */
  currentSelectedOptionId?: string | null;
  /** 是否在 assistant 文本前拼接 `${node.speaker}：`（默认 true，便于直接送入 AI 进阶上下文） */
  includeSpeakerPrefix?: boolean;
}

export interface ScenarioStepResult {
  currentNode: ScenarioNode;
  selectedOption: ScenarioOption;
  feedback: ScenarioFeedbackCard;
  nextNode: ScenarioNode | null;
  nextNodeId: string | null;
  nextChoicePath: string[];
  completed: boolean;
}

export interface ScenarioRewardResult {
  dimension: Dimension;
  baseXp: number;
  awardedXp: number;
  isFirstCompletion: boolean;
}

// ---------------------------------------------------------------------------
// 1. 情景包图完整性校验
// ---------------------------------------------------------------------------

/**
 * 校验情景包结构与对话图完整性：
 * 1. 通过 ScenarioPackSchema 严格校验（含 xpReward > 0、节点/选项 ID 唯一、无死链）；
 * 2. 从 startNodeId 出发所有节点均可达（无孤立死节点）；
 * 3. 所有节点均可沿着选项到达终点 nextNodeId === null（无无法退出的死循环陷阱）。
 */
export function validateScenarioPack(pack: unknown): ScenarioValidationResult {
  const parsed = ScenarioPackSchema.safeParse(pack);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map(
        (issue) => `${issue.path.map(String).join('.') || 'pack'}: ${issue.message}`
      ),
    };
  }

  const validPack = parsed.data;
  const errors: string[] = [];
  const nodeMap = new Map<string, ScenarioNode>();
  for (const node of validPack.nodes) {
    nodeMap.set(node.id, node);
  }

  // 1. 检查正向可达性（从 startNodeId BFS）
  const reachableFromStart = new Set<string>();
  const forwardQueue: string[] = [validPack.startNodeId];
  reachableFromStart.add(validPack.startNodeId);

  while (forwardQueue.length > 0) {
    const currentId = forwardQueue.shift()!;
    const currentNode = nodeMap.get(currentId);
    if (!currentNode) continue;

    for (const option of currentNode.options) {
      if (
        option.nextNodeId !== null &&
        !reachableFromStart.has(option.nextNodeId)
      ) {
        reachableFromStart.add(option.nextNodeId);
        forwardQueue.push(option.nextNodeId);
      }
    }
  }

  for (const node of validPack.nodes) {
    if (!reachableFromStart.has(node.id)) {
      errors.push(`存在从起点 ${validPack.startNodeId} 不可达的孤立节点：${node.id}`);
    }
  }

  // 2. 检查反向可达终点性（所有节点必须能够到达某个 nextNodeId === null 的终点）
  const reverseAdj = new Map<string, string[]>();
  const canReachTerminal = new Set<string>();
  const reverseQueue: string[] = [];

  for (const node of validPack.nodes) {
    for (const option of node.options) {
      if (option.nextNodeId === null) {
        if (!canReachTerminal.has(node.id)) {
          canReachTerminal.add(node.id);
          reverseQueue.push(node.id);
        }
      } else {
        const incoming = reverseAdj.get(option.nextNodeId) ?? [];
        incoming.push(node.id);
        reverseAdj.set(option.nextNodeId, incoming);
      }
    }
  }

  while (reverseQueue.length > 0) {
    const targetId = reverseQueue.shift()!;
    const predecessors = reverseAdj.get(targetId) ?? [];
    for (const prevId of predecessors) {
      if (!canReachTerminal.has(prevId)) {
        canReachTerminal.add(prevId);
        reverseQueue.push(prevId);
      }
    }
  }

  for (const node of validPack.nodes) {
    if (!canReachTerminal.has(node.id)) {
      errors.push(`节点 ${node.id} 无法到达任何终点（存在死循环或陷阱分支）`);
    }
  }

  // 3. 防御性再次确认所有选项 xpReward > 0
  for (const node of validPack.nodes) {
    for (const option of node.options) {
      if (option.xpReward <= 0) {
        errors.push(`节点 ${node.id} 选项 ${option.id} 的 xpReward 必须大于 0`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

// ---------------------------------------------------------------------------
// 2. 路径回放与状态机推进
// ---------------------------------------------------------------------------

function buildNodeMap(pack: ScenarioPack): Map<string, ScenarioNode> {
  const map = new Map<string, ScenarioNode>();
  for (const node of pack.nodes) {
    map.set(node.id, node);
  }
  return map;
}

function resolveOptionIdForNode(step: string, expectedNodeId: string): string {
  const colonIdx = step.indexOf(':');
  if (colonIdx > 0) {
    const stepNodeId = step.slice(0, colonIdx);
    const stepOptionId = step.slice(colonIdx + 1);
    if (stepNodeId !== expectedNodeId) {
      throw new Error(
        `选择路径节点不匹配：期望 ${expectedNodeId}，实际为 ${stepNodeId}`
      );
    }
    return stepOptionId;
  }
  return step;
}

/**
 * 根据历史 choicePath（支持 `"nodeId:optionId"` 或纯 `"optionId"`）完整回放情景节点与每步已选选项。
 */
export function replayScenarioPack(
  pack: ScenarioPack,
  choicePath: readonly string[]
): ScenarioReplayResult {
  const nodeMap = buildNodeMap(pack);
  let currentNodeId: string | null = pack.startNodeId;
  const steps: ScenarioReplayStep[] = [];
  const selectedOptions: ScenarioOption[] = [];
  const normalizedChoicePath: string[] = [];

  for (const step of choicePath) {
    if (currentNodeId === null) {
      throw new Error('选择路径超出关卡终点，存在多余步骤');
    }
    const node = nodeMap.get(currentNodeId);
    if (!node) {
      throw new Error(`情景节点不存在：${currentNodeId}`);
    }
    const optId = resolveOptionIdForNode(step, node.id);
    const option = node.options.find((opt) => opt.id === optId);
    if (!option) {
      throw new Error(`节点 ${node.id} 不存在选项：${optId}`);
    }

    const stepKey = `${node.id}:${option.id}`;
    steps.push({ node, selectedOption: option, stepKey });
    selectedOptions.push(option);
    normalizedChoicePath.push(stepKey);
    currentNodeId = option.nextNodeId;
  }

  if (currentNodeId === null) {
    return {
      steps,
      currentNode: null,
      completed: true,
      selectedOptions,
      normalizedChoicePath,
    };
  }

  const currentNode = nodeMap.get(currentNodeId);
  if (!currentNode) {
    throw new Error(`情景节点不存在：${currentNodeId}`);
  }

  return {
    steps,
    currentNode,
    completed: false,
    selectedOptions,
    normalizedChoicePath,
  };
}

/**
 * 根据历史 choicePath（支持 `"nodeId:optionId"` 或纯 `"optionId"`）回放情景状态机。
 */
export function getCurrentScenarioNode(
  pack: ScenarioPack,
  choicePath: readonly string[]
): ScenarioPlaybackState {
  const replay = replayScenarioPack(pack, choicePath);
  return {
    currentNode: replay.currentNode,
    completed: replay.completed,
    selectedOptions: replay.selectedOptions,
    normalizedChoicePath: replay.normalizedChoicePath,
  };
}

/**
 * 构造情景闯关多轮对话历史（供第 2 轮、第 3 轮触发 AI 动态进阶时传入）：
 * - 复用 `replayScenarioPack` 准确解析 `"nodeId:optionId"` 与纯 `"optionId"` 两种路径格式；
 * - 严格按 `assistant -> user -> assistant -> ...` 交替输出每步历史，绝不重复首轮提问；
 * - 若关卡尚未终结，追加当前待作答节点的 `prompt` 仅 1 次（如传入 `currentSelectedOptionId`，同步追加该轮用户选择）。
 */
export function buildScenarioConversationHistory(
  pack: ScenarioPack,
  choicePath: readonly string[],
  options: BuildScenarioConversationHistoryOptions = {}
): ScenarioConversationTurn[] {
  const replay = replayScenarioPack(pack, choicePath);
  const includeSpeakerPrefix = options.includeSpeakerPrefix ?? true;
  const formatPrompt = (node: ScenarioNode): string =>
    includeSpeakerPrefix ? `${node.speaker}：${node.prompt}` : node.prompt;

  const turns: ScenarioConversationTurn[] = [];
  let seq = 0;
  const nextTurnId = (prefix: string): string => `${prefix}-${++seq}`;

  for (const step of replay.steps) {
    turns.push({
      turnId: nextTurnId(`builtin-${step.node.id}-a`),
      role: 'assistant',
      content: formatPrompt(step.node),
      nodeId: step.node.id,
      speaker: step.node.speaker,
    });
    turns.push({
      turnId: nextTurnId(`builtin-${step.node.id}-u`),
      role: 'user',
      content: step.selectedOption.label,
      nodeId: step.node.id,
      optionId: step.selectedOption.id,
    });
  }

  if (!replay.completed && replay.currentNode !== null) {
    const activeNode = replay.currentNode;
    turns.push({
      turnId: nextTurnId(`builtin-${activeNode.id}-a`),
      role: 'assistant',
      content: formatPrompt(activeNode),
      nodeId: activeNode.id,
      speaker: activeNode.speaker,
    });

    const rawSelection = options.currentSelectedOptionId?.trim();
    if (rawSelection) {
      const resolvedOptId = resolveOptionIdForNode(rawSelection, activeNode.id);
      const picked = activeNode.options.find((opt) => opt.id === resolvedOptId);
      if (!picked) {
        throw new Error(`节点 ${activeNode.id} 不存在选项：${resolvedOptId}`);
      }
      turns.push({
        turnId: nextTurnId(`builtin-${activeNode.id}-u`),
        role: 'user',
        content: picked.label,
        nodeId: activeNode.id,
        optionId: picked.id,
      });
    }
  }

  return turns;
}

/**
 * 推进情景关卡状态机一步，返回当前选择反馈卡、下一节点、更新后的路径及通关判定。
 */
export function advanceScenario(
  pack: ScenarioPack,
  choicePath: readonly string[],
  optionId: string
): ScenarioStepResult {
  const playback = getCurrentScenarioNode(pack, choicePath);
  if (playback.completed || playback.currentNode === null) {
    throw new Error('情景关卡已通关，无法继续推进');
  }

  const currentNode = playback.currentNode;
  const selectedOption = currentNode.options.find((opt) => opt.id === optionId);
  if (!selectedOption) {
    throw new Error(`节点 ${currentNode.id} 不存在选项：${optionId}`);
  }

  const nodeMap = buildNodeMap(pack);
  let nextNode: ScenarioNode | null = null;
  if (selectedOption.nextNodeId !== null) {
    nextNode = nodeMap.get(selectedOption.nextNodeId) ?? null;
    if (!nextNode) {
      throw new Error(`无效的下一节点引用：${selectedOption.nextNodeId}`);
    }
  }

  const nextChoicePath = [
    ...playback.normalizedChoicePath,
    `${currentNode.id}:${selectedOption.id}`,
  ];

  const feedback: ScenarioFeedbackCard = {
    nodeId: currentNode.id,
    optionId: selectedOption.id,
    label: selectedOption.label,
    quality: selectedOption.quality,
    otherPartyFeeling: selectedOption.otherPartyFeeling,
    psychologyPrinciple: selectedOption.psychologyPrinciple,
    betterExample: selectedOption.betterExample,
    xpReward: selectedOption.xpReward,
  };

  return {
    currentNode,
    selectedOption,
    feedback,
    nextNode,
    nextNodeId: selectedOption.nextNodeId,
    nextChoicePath,
    completed: selectedOption.nextNodeId === null,
  };
}

// ---------------------------------------------------------------------------
// 3. 情景关卡首通/复练奖励计算
// ---------------------------------------------------------------------------

/**
 * 计算情景关卡通关 XP：
 * - 校验 choicePath 确实完整走通至终点；
 * - base = 路径上所有已选选项的 xpReward 之和；
 * - 首通（priorAttempts <= 0）：全额 base；
 * - 复练（priorAttempts > 0）：Math.max(1, Math.floor(base * 0.3))。
 */
export function computeScenarioReward(
  pack: ScenarioPack,
  choicePath: readonly string[],
  priorAttempts: number
): ScenarioRewardResult {
  if (!Number.isFinite(priorAttempts) || priorAttempts < 0) {
    throw new Error(`非法历史通关次数：${priorAttempts}`);
  }

  const playback = getCurrentScenarioNode(pack, choicePath);
  if (!playback.completed) {
    throw new Error('情景关卡尚未通关，无法结算奖励');
  }

  const pathXp = playback.selectedOptions.reduce(
    (sum, opt) => sum + opt.xpReward,
    0
  );
  const baseXp = pathXp > 0 ? pathXp : (pack.baseXp ?? 1);
  const isFirstCompletion = Math.floor(priorAttempts) <= 0;
  const awardedXp = isFirstCompletion
    ? baseXp
    : Math.max(
        1,
        Math.floor(baseXp * REWARD_XP_CONSTANTS.SCENARIO_REPEAT_RATIO)
      );

  return {
    dimension: pack.dimension,
    baseXp,
    awardedXp,
    isFirstCompletion,
  };
}
