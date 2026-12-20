import { GITHUB_LATEST_RELEASE_URL, GITHUB_REPO_URL } from './appUpdater';

/** Issue drafts are deliberately incapable of accepting a transcript, name, URL,
 * credentials or a free-form description. GitHub requires a separate submission. */
export const projectUrl = GITHUB_REPO_URL;
export const privacyUrl = projectUrl + '/blob/main/PRIVACY.md';
export const releasesUrl = GITHUB_LATEST_RELEASE_URL;

export const feedbackAreas = {
  voice: '语音对话', text: '文字对话', book: '读书问答', narration: '朗读指导',
  review: '练习复盘', quiz: '书中测验', other: '其他功能',
} as const;
export type FeedbackArea = keyof typeof feedbackAreas;
export const feedbackReasons = ['冒犯或歧视', '危险或不当建议', '隐私风险', '与原文不符', '其他内容问题'] as const;
export type FeedbackReason = typeof feedbackReasons[number];

export function contentReportDraft(area: FeedbackArea, reason: FeedbackReason, version: string) {
  if (!Object.prototype.hasOwnProperty.call(feedbackAreas, area) || !feedbackReasons.includes(reason)) {
    throw new Error('请选择问题类别');
  }
  const label = feedbackAreas[area];
  const title = '[AI 内容反馈] ' + label + ' · ' + reason;
  const body = [
    '功能　' + label,
    '问题　' + reason,
    ...(typeof version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(version) ? ['晴语 v' + version] : []),
    '', '<!-- 这是公开反馈。可补充不含隐私的简短描述。请勿粘贴原始对话、书摘、密钥或他人信息。 -->',
  ].join('\n');
  return projectUrl + '/issues/new?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(body);
}
