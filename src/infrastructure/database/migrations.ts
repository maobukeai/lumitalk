/**
 * 晴语（LumiTalk）v3.0 SQLite 11 张业务表 DDL 与幂等迁移脚本
 *
 * 严格对齐设计规格第 4.1 节与 src/domain/types.ts：
 * - schema_version = 8（通过 PRAGMA user_version 持久化）
 * - 开启 PRAGMA foreign_keys = ON 与 PRAGMA journal_mode = WAL
 * - 完整覆盖 11 张业务表的 PRIMARY KEY / CHECK / UNIQUE / FOREIGN KEY / 索引
 * - v1 -> v2 平滑幂等升级：补充 knowledge_items 6 个新字段与 voice_sessions.is_demo
 * - v2 -> v3 平滑幂等升级：补充 knowledge_items.local_only（卡片级「只在本机使用」标记）
 * - v3 -> v4 平滑幂等升级：补充 knowledge_items 8 个四层图书结构字段与 idx_knowledge_items_book_id 索引
 */

export const SQLITE_SCHEMA_VERSION = 8 as const;

export const BUSINESS_TABLE_NAMES = [
  'daily_checkins',
  'thought_records',
  'reward_events',
  'xp_ledger',
  'curriculum_progress',
  'care_profiles',
  'care_notes',
  'coach_sessions',
  'coach_messages',
  'knowledge_items',
  'voice_sessions',
] as const;

export type BusinessTableName = (typeof BUSINESS_TABLE_NAMES)[number];

/** 按子表优先的外键安全清空顺序（配合 PRAGMA foreign_keys = ON） */
export const DELETE_ORDER_TABLES: readonly BusinessTableName[] = [
  'xp_ledger',
  'reward_events',
  'coach_messages',
  'coach_sessions',
  'care_notes',
  'care_profiles',
  'daily_checkins',
  'thought_records',
  'curriculum_progress',
  'knowledge_items',
  'voice_sessions',
] as const;

/** 按父表优先的外键安全插入顺序 */
export const INSERT_ORDER_TABLES: readonly BusinessTableName[] = [
  'daily_checkins',
  'thought_records',
  'reward_events',
  'xp_ledger',
  'curriculum_progress',
  'care_profiles',
  'care_notes',
  'coach_sessions',
  'coach_messages',
  'knowledge_items',
  'voice_sessions',
] as const;

/** 供 migrations 执行的极简驱动接口（避免循环依赖） */
export interface MigrationSqlExecutor {
  exec(sql: string): Promise<void>;
  get<T extends Record<string, unknown>>(
    sql: string,
    params?: readonly (string | number | null | Uint8Array)[]
  ): Promise<T | null>;
  all?<T extends Record<string, unknown>>(
    sql: string,
    params?: readonly (string | number | null | Uint8Array)[]
  ): Promise<T[]>;
}

/** v1 完整 11 表建表与索引语句（全部幂等 IF NOT EXISTS） */
export const MIGRATION_V1_STATEMENTS: readonly string[] = [
  // 1. daily_checkins
  `CREATE TABLE IF NOT EXISTS daily_checkins (
    date TEXT PRIMARY KEY,
    mood INTEGER CHECK (mood IS NULL OR (mood >= 1 AND mood <= 5)),
    tasks_json TEXT NOT NULL,
    good_things_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  // 2. thought_records
  `CREATE TABLE IF NOT EXISTS thought_records (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    fact TEXT NOT NULL,
    feeling TEXT NOT NULL,
    assumption TEXT NOT NULL,
    actionable_step TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_thought_date ON thought_records(date, created_at DESC);`,

  // 3. reward_events
  `CREATE TABLE IF NOT EXISTS reward_events (
    event_key TEXT PRIMARY KEY,
    source_type TEXT NOT NULL CHECK (
      source_type IN (
        'checkin',
        'thought',
        'scenario',
        'card',
        'knowledge',
        'quiz',
        'roleplay',
        'voice_session',
        'care_log'
      )
    ),
    source_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_reward_source ON reward_events(source_type, source_id);`,

  // 4. xp_ledger
  `CREATE TABLE IF NOT EXISTS xp_ledger (
    id TEXT PRIMARY KEY,
    event_key TEXT NOT NULL REFERENCES reward_events(event_key) ON DELETE RESTRICT,
    dimension TEXT NOT NULL CHECK (
      dimension IN ('sunshine', 'expression', 'empathy', 'cognition', 'charm', 'care')
    ),
    delta INTEGER NOT NULL CHECK (delta > 0),
    UNIQUE(event_key, dimension)
  );`,
  `CREATE INDEX IF NOT EXISTS idx_xp_dimension ON xp_ledger(dimension);`,

  // 5. curriculum_progress
  `CREATE TABLE IF NOT EXISTS curriculum_progress (
    item_id TEXT PRIMARY KEY,
    item_type TEXT NOT NULL CHECK (item_type IN ('scenario', 'card')),
    status TEXT NOT NULL CHECK (status IN ('not_started', 'in_progress', 'completed')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    active_attempt_id TEXT,
    last_choice_path_json TEXT NOT NULL,
    bookmarked INTEGER NOT NULL DEFAULT 0 CHECK (bookmarked IN (0, 1)),
    updated_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_curriculum_type ON curriculum_progress(item_type, updated_at DESC);`,

  // 6. care_profiles
  `CREATE TABLE IF NOT EXISTS care_profiles (
    id TEXT PRIMARY KEY,
    nickname TEXT NOT NULL,
    relationship TEXT NOT NULL,
    likes TEXT NOT NULL,
    dislikes_taboos TEXT NOT NULL,
    care_details TEXT NOT NULL,
    recent_events TEXT NOT NULL,
    important_dates_json TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    updated_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_care_profiles_archived ON care_profiles(archived, updated_at DESC);`,

  // 7. care_notes
  `CREATE TABLE IF NOT EXISTS care_notes (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES care_profiles(id) ON DELETE RESTRICT,
    note_type TEXT NOT NULL CHECK (note_type IN ('detail', 'action', 'review')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_care_notes_profile ON care_notes(profile_id, created_at DESC);`,

  // 8. coach_sessions
  `CREATE TABLE IF NOT EXISTS coach_sessions (
    id TEXT PRIMARY KEY,
    mode TEXT NOT NULL CHECK (mode IN ('roleplay', 'advisor')),
    preset_id TEXT,
    title TEXT NOT NULL,
    profile_id TEXT REFERENCES care_profiles(id) ON DELETE SET NULL,
    is_offline INTEGER NOT NULL DEFAULT 0 CHECK (is_offline IN (0, 1)),
    endpoint_id TEXT,
    context_json TEXT,
    status TEXT NOT NULL CHECK (
      status IN ('active', 'pending_review', 'reviewed', 'pending_advice', 'answered')
    ),
    review_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_coach_sessions_mode ON coach_sessions(mode, updated_at DESC);`,

  // 9. coach_messages
  `CREATE TABLE IF NOT EXISTS coach_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES coach_sessions(id) ON DELETE CASCADE,
    turn_id TEXT NOT NULL,
    seq INTEGER NOT NULL CHECK (seq >= 0),
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    structured_json TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(session_id, turn_id, role),
    UNIQUE(session_id, seq)
  );`,
  `CREATE INDEX IF NOT EXISTS idx_coach_messages_session ON coach_messages(session_id, seq ASC);`,

  // 10. knowledge_items
  `CREATE TABLE IF NOT EXISTS knowledge_items (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    dimension TEXT NOT NULL CHECK (
      dimension IN ('sunshine', 'expression', 'empathy', 'cognition', 'charm', 'care')
    ),
    source TEXT NOT NULL CHECK (source IN ('builtin', 'user')),
    source_label TEXT NOT NULL,
    summary TEXT NOT NULL,
    core_mechanism TEXT NOT NULL,
    common_pitfall TEXT NOT NULL,
    mantra TEXT NOT NULL,
    example_dialogue TEXT NOT NULL,
    user_note TEXT NOT NULL DEFAULT '',
    mastery TEXT NOT NULL CHECK (mastery IN ('new', 'learning', 'review', 'mastered')),
    next_review_at TEXT,
    review_count INTEGER NOT NULL DEFAULT 0 CHECK (review_count >= 0),
    bookmarked INTEGER NOT NULL DEFAULT 0 CHECK (bookmarked IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    book_id TEXT,
    book_title TEXT NOT NULL DEFAULT '',
    book_author TEXT NOT NULL DEFAULT '',
    book_cover_color TEXT NOT NULL DEFAULT '',
    chapter_id TEXT,
    chapter_index INTEGER NOT NULL DEFAULT 0 CHECK (chapter_index >= 0),
    chapter_title TEXT NOT NULL DEFAULT '',
    life_case TEXT NOT NULL DEFAULT ''
  );`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_dimension ON knowledge_items(dimension);`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_source ON knowledge_items(source);`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_mastery ON knowledge_items(mastery, next_review_at);`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_items_book_id ON knowledge_items(book_id, chapter_index);`,

  // 11. voice_sessions
  `CREATE TABLE IF NOT EXISTS voice_sessions (
    id TEXT PRIMARY KEY,
    voice_mode TEXT NOT NULL CHECK (voice_mode IN ('kb_rag', 'doc_quiz', 'free_talk')),
    transport TEXT NOT NULL CHECK (transport IN ('gemini_live', 'turn_audio', 'device_speech')),
    endpoint_id TEXT,
    loaded_knowledge_ids_json TEXT NOT NULL,
    cited_knowledge_ids_json TEXT NOT NULL,
    duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
    prosody_json TEXT,
    transcript_json TEXT NOT NULL,
    review_json TEXT,
    status TEXT NOT NULL CHECK (status IN ('active', 'pending_review', 'reviewed')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_voice_sessions_mode ON voice_sessions(voice_mode, created_at DESC);`,
] as const;

export const MIGRATION_V1_SQL = MIGRATION_V1_STATEMENTS.join('\n');

export interface ColumnMigration {
  readonly table: BusinessTableName;
  readonly column: string;
  readonly ddl: string;
}

/** v2 增量列迁移（幂等：执行前检查列是否已存在，安全支持全新建库与 v1 老库升级） */
export const MIGRATION_V2_COLUMNS: readonly ColumnMigration[] = [
  {
    table: 'knowledge_items',
    column: 'raw_source_text',
    ddl: "ALTER TABLE knowledge_items ADD COLUMN raw_source_text TEXT NOT NULL DEFAULT '';",
  },
  {
    table: 'knowledge_items',
    column: 'source_group_id',
    ddl: 'ALTER TABLE knowledge_items ADD COLUMN source_group_id TEXT;',
  },
  {
    table: 'knowledge_items',
    column: 'section_title',
    ddl: "ALTER TABLE knowledge_items ADD COLUMN section_title TEXT NOT NULL DEFAULT '';",
  },
  {
    table: 'knowledge_items',
    column: 'section_index',
    ddl: 'ALTER TABLE knowledge_items ADD COLUMN section_index INTEGER NOT NULL DEFAULT 0 CHECK (section_index >= 0);',
  },
  {
    table: 'knowledge_items',
    column: 'content_hash',
    ddl: 'ALTER TABLE knowledge_items ADD COLUMN content_hash TEXT;',
  },
  {
    table: 'knowledge_items',
    column: 'last_reviewed_date',
    ddl: 'ALTER TABLE knowledge_items ADD COLUMN last_reviewed_date TEXT;',
  },
  {
    table: 'voice_sessions',
    column: 'is_demo',
    ddl: 'ALTER TABLE voice_sessions ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1));',
  },
] as const;

export const MIGRATION_V2_INDEX_STATEMENTS: readonly string[] = [
  'CREATE INDEX IF NOT EXISTS idx_knowledge_source_group ON knowledge_items(source_group_id, section_index);',
  'CREATE INDEX IF NOT EXISTS idx_knowledge_content_hash ON knowledge_items(content_hash);',
] as const;

/** v3 增量列迁移（幂等：执行前通过 PRAGMA table_info 检查列不存在再执行，安全支持新库与 v1/v2 升级） */
export const MIGRATION_V3_COLUMNS: readonly ColumnMigration[] = [
  {
    table: 'knowledge_items',
    column: 'local_only',
    ddl: 'ALTER TABLE knowledge_items ADD COLUMN local_only INTEGER NOT NULL DEFAULT 0 CHECK (local_only IN (0, 1));',
  },
] as const;

/** v4 增量列迁移（幂等：执行前通过 PRAGMA table_info 检查列不存在再执行，兼容新库与 v1/v2/v3 升级） */
export const MIGRATION_V4_COLUMNS: readonly ColumnMigration[] = [
  {
    table: 'knowledge_items',
    column: 'book_id',
    ddl: 'ALTER TABLE knowledge_items ADD COLUMN book_id TEXT;',
  },
  {
    table: 'knowledge_items',
    column: 'book_title',
    ddl: "ALTER TABLE knowledge_items ADD COLUMN book_title TEXT NOT NULL DEFAULT '';",
  },
  {
    table: 'knowledge_items',
    column: 'book_author',
    ddl: "ALTER TABLE knowledge_items ADD COLUMN book_author TEXT NOT NULL DEFAULT '';",
  },
  {
    table: 'knowledge_items',
    column: 'book_cover_color',
    ddl: "ALTER TABLE knowledge_items ADD COLUMN book_cover_color TEXT NOT NULL DEFAULT '';",
  },
  {
    table: 'knowledge_items',
    column: 'chapter_id',
    ddl: 'ALTER TABLE knowledge_items ADD COLUMN chapter_id TEXT;',
  },
  {
    table: 'knowledge_items',
    column: 'chapter_index',
    ddl: 'ALTER TABLE knowledge_items ADD COLUMN chapter_index INTEGER NOT NULL DEFAULT 0 CHECK (chapter_index >= 0);',
  },
  {
    table: 'knowledge_items',
    column: 'chapter_title',
    ddl: "ALTER TABLE knowledge_items ADD COLUMN chapter_title TEXT NOT NULL DEFAULT '';",
  },
  {
    table: 'knowledge_items',
    column: 'life_case',
    ddl: "ALTER TABLE knowledge_items ADD COLUMN life_case TEXT NOT NULL DEFAULT '';",
  },
] as const;

function createVoiceClipsSql(table: 'voice_clips' | 'voice_clips_v8', sessionsTable: 'voice_sessions' | 'voice_sessions_v8') {
  return `CREATE TABLE IF NOT EXISTS ${table} (
  clip_id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES ${sessionsTable}(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK (seq >= 0),
  uri TEXT NOT NULL,
  UNIQUE (session_id, seq)
);`;
}

/** Internal storage only. Export reassembles the original 11-table backup format. */
export const MIGRATION_V7_CLIPS = createVoiceClipsSql('voice_clips', 'voice_sessions');

const V8_VOICE_SESSION_COLUMNS = `id, voice_mode, transport, endpoint_id,
  loaded_knowledge_ids_json, cited_knowledge_ids_json, duration_sec, prosody_json,
  transcript_json, review_json, status, created_at, updated_at, is_demo, overview_json`;

const MIGRATION_V8_VOICE_STATEMENTS = [
  `CREATE TABLE voice_sessions_v8 (
    id TEXT PRIMARY KEY,
    voice_mode TEXT NOT NULL CHECK (voice_mode IN ('kb_rag', 'doc_quiz', 'free_talk')),
    transport TEXT NOT NULL CHECK (transport IN ('gemini_live', 'openai_realtime', 'turn_audio', 'device_speech')),
    endpoint_id TEXT,
    loaded_knowledge_ids_json TEXT NOT NULL,
    cited_knowledge_ids_json TEXT NOT NULL,
    duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
    prosody_json TEXT,
    transcript_json TEXT NOT NULL,
    review_json TEXT,
    status TEXT NOT NULL CHECK (status IN ('active', 'pending_review', 'reviewed')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
    overview_json TEXT
  );`,
  `INSERT INTO voice_sessions_v8 (${V8_VOICE_SESSION_COLUMNS})
    SELECT ${V8_VOICE_SESSION_COLUMNS} FROM voice_sessions;`,
  createVoiceClipsSql('voice_clips_v8', 'voice_sessions_v8'),
  `INSERT INTO voice_clips_v8 (clip_id, session_id, seq, uri)
    SELECT clip_id, session_id, seq, uri FROM voice_clips;`,
  `UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE(
    (SELECT seq FROM sqlite_sequence WHERE name = 'voice_clips'), 0
  )) WHERE name = 'voice_clips_v8';`,
  'DROP TABLE voice_clips;',
  'DROP TABLE voice_sessions;',
  'ALTER TABLE voice_sessions_v8 RENAME TO voice_sessions;',
  'ALTER TABLE voice_clips_v8 RENAME TO voice_clips;',
  'CREATE INDEX idx_voice_sessions_mode ON voice_sessions(voice_mode, created_at DESC);',
] as const;

/** 只读列表索引不参与备份。旧会话在初始化时逐条补齐。 */
export const MIGRATION_V6_COLUMNS: readonly ColumnMigration[] = [
  { table: 'voice_sessions', column: 'overview_json',
    ddl: 'ALTER TABLE voice_sessions ADD COLUMN overview_json TEXT;' },
];

export const MIGRATION_V5_COLUMNS: readonly ColumnMigration[] = [
  {
    table: 'knowledge_items',
    column: 'ai_refined_at',
    ddl: 'ALTER TABLE knowledge_items ADD COLUMN ai_refined_at TEXT;',
  },
];

export const MIGRATION_V4_INDEX_STATEMENTS: readonly string[] = [
  'CREATE INDEX IF NOT EXISTS idx_knowledge_items_book_id ON knowledge_items(book_id, chapter_index);',
] as const;

async function getExistingTableColumns(
  driver: MigrationSqlExecutor,
  table: BusinessTableName
): Promise<Set<string> | null> {
  if (!driver.all) {
    return null;
  }
  const rows = await driver.all<Record<string, unknown>>(
    `PRAGMA table_info(${table});`
  );
  return new Set(rows.map((row) => String(row.name)));
}

async function applyColumnMigrations(
  driver: MigrationSqlExecutor,
  columns: readonly ColumnMigration[]
): Promise<void> {
  const columnCache = new Map<BusinessTableName, Set<string> | null>();

  for (const migration of columns) {
    if (!columnCache.has(migration.table)) {
      columnCache.set(
        migration.table,
        await getExistingTableColumns(driver, migration.table)
      );
    }
    const existingColumns = columnCache.get(migration.table) ?? null;
    if (existingColumns?.has(migration.column)) {
      continue;
    }

    try {
      await driver.exec(migration.ddl);
      existingColumns?.add(migration.column);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/duplicate column name/i.test(msg)) {
        existingColumns?.add(migration.column);
        continue;
      }
      throw err;
    }
  }
}

async function applyV2Migration(driver: MigrationSqlExecutor): Promise<void> {
  await applyColumnMigrations(driver, MIGRATION_V2_COLUMNS);

  for (const indexStmt of MIGRATION_V2_INDEX_STATEMENTS) {
    await driver.exec(indexStmt);
  }
}

async function applyV3Migration(driver: MigrationSqlExecutor): Promise<void> {
  await applyColumnMigrations(driver, MIGRATION_V3_COLUMNS);
}

async function applyV4Migration(driver: MigrationSqlExecutor): Promise<void> {
  await applyColumnMigrations(driver, MIGRATION_V4_COLUMNS);

  for (const indexStmt of MIGRATION_V4_INDEX_STATEMENTS) {
    await driver.exec(indexStmt);
  }
}

/**
 * 幂等执行 SQLite PRAGMA 配置与 v1 至 v8 表结构迁移。
 * - 始终启用外键约束（PRAGMA foreign_keys = ON）
 * - 尝试开启 WAL 模式（内存库会自动保持 memory，不影响执行）
 * - 基于 PRAGMA user_version 保证重复调用零副作用，兼容全新建库与 v1/v2/v3 老库平滑升级
 */
export async function runSqliteMigrations(
  driver: MigrationSqlExecutor
): Promise<number> {
  try {
    await driver.exec('PRAGMA foreign_keys = ON;');
    await driver.exec('PRAGMA journal_mode = WAL;');

    const versionRow = await driver.get<{ user_version: number }>(
      'PRAGMA user_version;'
    );
    const currentVersion = Number(versionRow?.user_version ?? 0);

    if (currentVersion > SQLITE_SCHEMA_VERSION) {
      throw new Error(
        `本地数据库版本（v${currentVersion}）高于当前应用支持版本（v${SQLITE_SCHEMA_VERSION}），请先升级应用。`
      );
    }

    if (currentVersion >= SQLITE_SCHEMA_VERSION) {
      return currentVersion;
    }

    await driver.exec('BEGIN IMMEDIATE;');
    try {
      if (currentVersion < 1) {
        for (const stmt of MIGRATION_V1_STATEMENTS) {
          await driver.exec(stmt);
        }
      }
      if (currentVersion < 2) {
        await applyV2Migration(driver);
      }
      if (currentVersion < 3) {
        await applyV3Migration(driver);
      }
      if (currentVersion < 4) {
        await applyV4Migration(driver);
      }
      if (currentVersion < 5) {
        await applyColumnMigrations(driver, MIGRATION_V5_COLUMNS);
      }
      if (currentVersion < 6) {
        await applyColumnMigrations(driver, MIGRATION_V6_COLUMNS);
      }
      if (currentVersion < 7) await driver.exec(MIGRATION_V7_CLIPS);
      if (currentVersion < 8) {
        for (const stmt of MIGRATION_V8_VOICE_STATEMENTS) {
          await driver.exec(stmt);
        }
      }
      await driver.exec(`PRAGMA user_version = ${SQLITE_SCHEMA_VERSION};`);
      await driver.exec('COMMIT;');
    } catch (migrationError) {
      try {
        await driver.exec('ROLLBACK;');
      } catch {
        // 忽略回滚失败，保留原始迁移异常
      }
      throw migrationError;
    }

    return SQLITE_SCHEMA_VERSION;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`初始化 SQLite 数据库结构失败：${detail}`);
  }
}
