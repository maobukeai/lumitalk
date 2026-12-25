export interface DataVaultReadingStats {
  books: number;
  bookmarks: number;
  notes: number;
  favorites: number;
  interests: number;
  covers: number;
}

export interface DataVaultBreakdownItem {
  readonly id: string;
  readonly label: string;
  readonly value: string;
}

export interface DataVaultAudioCounts {
  embeddedAudioCount: number;
  localOnlyAudioCount: number;
  preferLight: boolean;
}

export interface DataVaultAudioSummary {
  hasAudio: boolean;
  totalAudioCount: number;
  title: string;
  subtitle: string;
  useWarmAccent: boolean;
}

export function buildReadingBreakdownItems(
  stats: DataVaultReadingStats
): DataVaultBreakdownItem[] {
  return [
    { id: 'books', label: '阅读进度', value: `${Math.max(0, stats.books)} 本` },
    { id: 'bookmarks', label: '章节书签', value: `${Math.max(0, stats.bookmarks)} 处` },
    { id: 'notes', label: '划线笔记', value: `${Math.max(0, stats.notes)} 条` },
    { id: 'favorites', label: '收藏回复', value: `${Math.max(0, stats.favorites)} 条` },
    { id: 'interests', label: '兴趣偏好', value: `${Math.max(0, stats.interests)} 项` },
    { id: 'covers', label: '已保存封面', value: `${Math.max(0, stats.covers)} 本` },
  ];
}

export function buildReadingBreakdownSummary(
  stats: DataVaultReadingStats
): string {
  const candidates: string[] = [];
  if (stats.books > 0) candidates.push(`${stats.books} 本在读`);
  if (stats.notes > 0) candidates.push(`${stats.notes} 笔记`);
  if (stats.favorites > 0) candidates.push(`${stats.favorites} 收藏`);
  if (stats.covers > 0) candidates.push(`${stats.covers} 封面`);
  if (stats.bookmarks > 0) candidates.push(`${stats.bookmarks} 书签`);
  if (stats.interests > 0) candidates.push(`${stats.interests} 偏好`);

  if (candidates.length === 0) {
    return '阅读进度、笔记、收藏等 6 项明细';
  }
  return `含 ${candidates.slice(0, 4).join(' · ')}`;
}

export function resolveBackupAudioSummary(
  counts: DataVaultAudioCounts,
  includeRecordings: boolean,
  recordingChoice: boolean | null,
  audioSizeHint: string
): DataVaultAudioSummary {
  const embedded = Math.max(0, counts.embeddedAudioCount);
  const localOnly = Math.max(0, counts.localOnlyAudioCount);
  const totalAudioCount = embedded + localOnly;

  if (totalAudioCount === 0) {
    return {
      hasAudio: false,
      totalAudioCount: 0,
      title: '',
      subtitle: '',
      useWarmAccent: false,
    };
  }

  const sizePrefix = audioSizeHint.trim();
  const detailParts: string[] = [];
  if (includeRecordings) {
    if (embedded > 0) detailParts.push(`${embedded} 条随文件迁移`);
    if (localOnly > 0) detailParts.push(`${localOnly} 条仅原设备可用`);
    if (counts.preferLight) {
      detailParts.push('文件较大，建议关掉改用轻量备份');
    }
  } else if (counts.preferLight && recordingChoice === null) {
    detailParts.push('已默认选轻量备份，要迁移原声可开启');
  } else {
    detailParts.push('仅导出文字与学习数据，本机录音不变');
  }

  const subtitle = [sizePrefix, detailParts.join(' · ')]
    .filter(Boolean)
    .join(' · ');

  return {
    hasAudio: true,
    totalAudioCount,
    title: `备份包含 ${totalAudioCount} 条通话录音`,
    subtitle,
    useWarmAccent: includeRecordings && embedded > 0,
  };
}
