import { EventEmitter } from 'node:events'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { ExecutionReceipt } from '../shared/contracts.ts'
import { runCalls } from '../shared/observability.ts'
import type { PolicyEventRecord } from '../shared/policy.ts'
import type { CrewContext, Mode, Run, RunEvent, RunStatus, ScheduleEntry, Usage } from '../shared/workbench.ts'

type Bucket =
  | 'workflows'
  | 'versions'
  | 'runs'
  | 'agents'
  | 'skills'
  | 'schedules'
  | 'sessions'
  | 'outbox'
  | 'crew-plans'
  | 'builder-drafts'
  | 'assistant'
  | 'metadata'
  | 'research-assets'
  | 'research-analysis'
  | 'account-snapshots'
  | 'content-assets'
  | 'publish-jobs'
  | 'xhs-followups'
  | 'xhs-comment-inboxes'
  | 'browser-publish-jobs'
  | 'browser-preview-articles'
  | 'wechat-drafts'
  | 'wechat-followups'

type EventInput = Omit<RunEvent, 'id'>

export interface IndexedSkillAttemptStat {
  id: string
  version: number
  checked: boolean
  passed: boolean
}

export interface IndexedRunSummary {
  id: string
  workflowId: string
  operationProjectId?: string
  parentRunId?: string
  name: string
  version: number | null
  mode: Mode
  status: RunStatus
  createdAt: number
  updatedAt: number
  isolatedNode?: string
  degraded: boolean
  crew?: CrewContext
  calls: Usage[]
  skillStats: IndexedSkillAttemptStat[]
}

function summarizeRun(run: Run, updatedAt: number): IndexedRunSummary {
  const calls = runCalls(run)
  let degraded = false
  const skillStats: IndexedSkillAttemptStat[] = []
  for (const step of run.graph?.nodes ?? []) {
    const attempts = run.nodes?.[step.id]?.attempts ?? []
    for (const attempt of attempts) {
      if (!attempt.output) continue
      const out = attempt.output
      if (out.degraded === true || (out.trend_gate && typeof out.trend_gate === 'object' && (out.trend_gate as { degraded?: unknown }).degraded === true)) {
        degraded = true
      }
      for (const skill of step.agent?.skills ?? []) {
        const checks = Array.isArray(out.skillChecks) ? out.skillChecks : []
        const match = checks.find((item: unknown) => {
          if (!item || typeof item !== 'object') return false
          const rec = item as { skillId?: string; skill?: string; version?: number; passed?: unknown }
          return (rec.skillId === skill.id || (!rec.skillId && rec.skill === skill.name)) && rec.version === skill.version
        }) as { passed?: boolean } | undefined
        const receiptChecked = attempt.receipt && attempt.receipt.skillId === skill.id && attempt.receipt.skillVersion === skill.version
        const checked = typeof match?.passed === 'boolean' || Boolean(receiptChecked)
        const passed = typeof match?.passed === 'boolean' ? match.passed : Boolean(attempt.receipt?.passed)
        skillStats.push({ id: skill.id, version: skill.version, checked, passed })
      }
    }
  }
  return {
    id: run.id,
    workflowId: run.workflowId,
    operationProjectId: typeof run.input?.operationProjectId === 'string' ? run.input.operationProjectId : undefined,
    parentRunId: typeof run.input?.parentRunId === 'string' ? run.input.parentRunId : undefined,
    name: run.name,
    version: run.version,
    mode: run.mode,
    status: run.status,
    createdAt: run.createdAt,
    updatedAt,
    isolatedNode: run.isolatedNode,
    degraded,
    crew: run.crew,
    calls,
    skillStats,
  }
}

export class Store {
  readonly updates = new EventEmitter().setMaxListeners(0)
  private readonly db: DatabaseSync
  private insideTransaction = false
  private notifications: Array<{ id: number; runId?: string }> = []

  constructor(filename: string) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(filename)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS records (
        bucket TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY (bucket, id)
      );
      CREATE INDEX IF NOT EXISTS records_recent ON records (bucket, updated_at DESC);
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, body TEXT, occurred_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_by_run ON events (run_id, id);
      CREATE TABLE IF NOT EXISTS schedule_runs (
        schedule_id TEXT NOT NULL, at INTEGER NOT NULL, workflow_id TEXT NOT NULL, reason TEXT NOT NULL, run_id TEXT,
        PRIMARY KEY (schedule_id, at)
      );
      CREATE INDEX IF NOT EXISTS schedule_runs_by_workflow ON schedule_runs (workflow_id, at DESC);
      CREATE TABLE IF NOT EXISTS run_summaries (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        operation_project_id TEXT,
        parent_run_id TEXT,
        name TEXT NOT NULL,
        version INTEGER,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        isolated_node TEXT,
        degraded INTEGER NOT NULL DEFAULT 0,
        summary_body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS run_summaries_history ON run_summaries (updated_at DESC, created_at DESC, mode, status);
      CREATE INDEX IF NOT EXISTS run_summaries_workflow ON run_summaries (workflow_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS execution_receipts (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        attempt_number INTEGER NOT NULL,
        platform TEXT NOT NULL,
        skill_id TEXT,
        skill_version INTEGER,
        invoked INTEGER NOT NULL,
        passed INTEGER NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        ai_score REAL,
        degraded INTEGER NOT NULL DEFAULT 0,
        policy_mode TEXT,
        policy_action TEXT,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS execution_receipts_run ON execution_receipts (run_id, node_id, attempt_number);
      CREATE INDEX IF NOT EXISTS execution_receipts_platform ON execution_receipts (platform, created_at DESC);
      CREATE TABLE IF NOT EXISTS policy_events (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        run_id TEXT,
        platform TEXT NOT NULL,
        rule TEXT NOT NULL,
        mode TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT NOT NULL,
        occurred_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS policy_events_recent ON policy_events (occurred_at DESC);
    `)
    this.backfillRunSummariesIfNeeded()
  }

  private backfillRunSummariesIfNeeded() {
    const indexedCount = Number(this.db.prepare('SELECT COUNT(*) AS c FROM run_summaries').get()?.c ?? 0)
    const rawCount = Number(this.db.prepare("SELECT COUNT(*) AS c FROM records WHERE bucket='runs'").get()?.c ?? 0)
    if (rawCount === 0 || indexedCount >= rawCount) return
    this.transaction(() => {
      const rows = this.db.prepare("SELECT id, body, updated_at FROM records WHERE bucket='runs'").iterate()
      for (const row of rows) {
        const id = String(row.id)
        if (this.db.prepare('SELECT 1 FROM run_summaries WHERE id=?').get(id)) continue
        try {
          const run = JSON.parse(String(row.body)) as Run
          this.upsertRunSummary(run, Number(row.updated_at))
        } catch {
          // Ignore malformed legacy entries
        }
      }
    })
  }

  private upsertRunSummary(run: Run, now: number) {
    const summary = summarizeRun(run, now)
    this.db.prepare(`
      INSERT INTO run_summaries (
        id, workflow_id, operation_project_id, parent_run_id, name, version,
        mode, status, created_at, updated_at, isolated_node, degraded, summary_body
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        workflow_id=excluded.workflow_id,
        operation_project_id=excluded.operation_project_id,
        parent_run_id=excluded.parent_run_id,
        name=excluded.name,
        version=excluded.version,
        mode=excluded.mode,
        status=excluded.status,
        created_at=excluded.created_at,
        updated_at=excluded.updated_at,
        isolated_node=excluded.isolated_node,
        degraded=excluded.degraded,
        summary_body=excluded.summary_body
    `).run(
      summary.id,
      summary.workflowId,
      summary.operationProjectId ?? null,
      summary.parentRunId ?? null,
      summary.name,
      summary.version ?? null,
      summary.mode,
      summary.status,
      summary.createdAt,
      summary.updatedAt,
      summary.isolatedNode ?? null,
      summary.degraded ? 1 : 0,
      JSON.stringify({ crew: summary.crew, calls: summary.calls, skillStats: summary.skillStats }),
    )
  }

  transaction<T>(action: () => T): T {
    if (this.insideTransaction) return action()
    this.db.exec('BEGIN IMMEDIATE')
    this.insideTransaction = true
    let result: T
    try {
      result = action()
      this.db.exec('COMMIT')
    } catch (cause) {
      this.db.exec('ROLLBACK')
      this.notifications = []
      throw cause
    } finally {
      this.insideTransaction = false
    }
    const pending = this.notifications
    this.notifications = []
    for (const item of pending) this.updates.emit('update', item)
    return result
  }

  get<T>(bucket: Bucket, id: string): T | undefined {
    const row = this.db.prepare('SELECT body FROM records WHERE bucket=? AND id=?').get(bucket, id)
    return row ? JSON.parse(String(row.body)) as T : undefined
  }

  put<T>(bucket: Bucket, id: string, data: T, now = Date.now()) {
    this.db.prepare(`INSERT INTO records (bucket,id,body,updated_at) VALUES (?,?,?,?)
      ON CONFLICT(bucket,id) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at`).run(bucket, id, JSON.stringify(data), now)
    if (bucket === 'runs' && data && typeof data === 'object' && 'id' in data && 'workflowId' in data) {
      this.upsertRunSummary(data as unknown as Run, now)
    }
  }

  list<T>(bucket: Bucket, limit = 300): T[] {
    return this.db.prepare('SELECT body FROM records WHERE bucket=? ORDER BY updated_at DESC, rowid ASC LIMIT ?')
      .all(bucket, limit).map(row => JSON.parse(String(row.body)) as T)
  }

  *historySummaries(since: number, mode?: Mode, status?: RunStatus): Iterable<IndexedRunSummary> {
    const rows = this.db.prepare(`
      SELECT id, workflow_id, operation_project_id, parent_run_id, name, version,
             mode, status, created_at, updated_at, isolated_node, degraded, summary_body
      FROM run_summaries
      WHERE updated_at >= ? AND created_at >= ?
        AND (? IS NULL OR mode = ?)
        AND (? IS NULL OR status = ?)
      ORDER BY updated_at DESC, rowid ASC
    `).iterate(since, since, mode ?? null, mode ?? null, status ?? null, status ?? null)
    for (const row of rows) {
      const parsed = JSON.parse(String(row.summary_body)) as { crew?: CrewContext; calls?: Usage[]; skillStats?: IndexedSkillAttemptStat[] }
      yield {
        id: String(row.id),
        workflowId: String(row.workflow_id),
        operationProjectId: typeof row.operation_project_id === 'string' ? row.operation_project_id : undefined,
        parentRunId: typeof row.parent_run_id === 'string' ? row.parent_run_id : undefined,
        name: String(row.name),
        version: typeof row.version === 'number' ? row.version : null,
        mode: row.mode as Mode,
        status: row.status as RunStatus,
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
        isolatedNode: typeof row.isolated_node === 'string' ? row.isolated_node : undefined,
        degraded: Number(row.degraded) === 1,
        crew: parsed.crew,
        calls: parsed.calls ?? [],
        skillStats: parsed.skillStats ?? [],
      }
    }
  }

  *history(since: number, mode?: Mode, status?: RunStatus): Iterable<Run> {
    const rows = this.db.prepare(`SELECT body FROM records WHERE bucket='runs' AND updated_at >= ?
      AND json_extract(body,'$.createdAt') >= ?
      AND (? IS NULL OR json_extract(body,'$.mode')=?)
      AND (? IS NULL OR json_extract(body,'$.status')=?)
      ORDER BY updated_at DESC, rowid ASC`).iterate(since, since, mode ?? null, mode ?? null, status ?? null, status ?? null)
    for (const row of rows) yield JSON.parse(String(row.body)) as Run
  }

  runsWith(statuses: string[]): string[] {
    return this.db.prepare(`SELECT id FROM run_summaries WHERE status IN (${statuses.map(() => '?').join(',')})`)
      .all(...statuses).map(row => String(row.id))
  }

  workflowRuns(ids: string[], limit: number, parentRunId?: string): Run[] {
    return this.db.prepare(`SELECT r.body FROM run_summaries s JOIN records r ON r.bucket='runs' AND r.id=s.id
      WHERE s.workflow_id IN (${ids.map(() => '?').join(',')})
      AND (? IS NULL OR s.parent_run_id=?) ORDER BY s.updated_at DESC LIMIT ?`)
      .all(...ids, parentRunId ?? null, parentRunId ?? null, limit).map(row => JSON.parse(String(row.body)) as Run)
  }

  delete(bucket: Bucket, id: string) {
    this.db.prepare('DELETE FROM records WHERE bucket=? AND id=?').run(bucket, id)
    if (bucket === 'runs') {
      this.db.prepare('DELETE FROM run_summaries WHERE id=?').run(id)
      this.db.prepare('DELETE FROM execution_receipts WHERE run_id=?').run(id)
    }
  }

  recordReceipt(receipt: ExecutionReceipt) {
    this.db.prepare(`
      INSERT INTO execution_receipts (
        id, run_id, node_id, attempt_number, platform, skill_id, skill_version,
        invoked, passed, retry_count, ai_score, degraded, policy_mode, policy_action, body, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        passed=excluded.passed,
        retry_count=excluded.retry_count,
        ai_score=excluded.ai_score,
        degraded=excluded.degraded,
        policy_mode=excluded.policy_mode,
        policy_action=excluded.policy_action,
        body=excluded.body,
        created_at=excluded.created_at
    `).run(
      receipt.id,
      receipt.runId,
      receipt.nodeId,
      receipt.attemptNumber,
      receipt.platform,
      receipt.skillId ?? null,
      receipt.skillVersion ?? null,
      receipt.invoked ? 1 : 0,
      receipt.passed ? 1 : 0,
      receipt.retryCount,
      receipt.aiScore ?? null,
      receipt.degraded ? 1 : 0,
      receipt.policyMode ?? null,
      receipt.policyAction ?? null,
      JSON.stringify(receipt),
      receipt.createdAt,
    )
  }

  receiptsForRun(runId: string): ExecutionReceipt[] {
    return this.db.prepare('SELECT body FROM execution_receipts WHERE run_id=? ORDER BY created_at ASC')
      .all(runId).map(row => JSON.parse(String(row.body)) as ExecutionReceipt)
  }

  listReceipts(limit = 500): ExecutionReceipt[] {
    return this.db.prepare('SELECT body FROM execution_receipts ORDER BY created_at DESC LIMIT ?')
      .all(limit).map(row => JSON.parse(String(row.body)) as ExecutionReceipt)
  }

  recordPolicyEvent(record: PolicyEventRecord) {
    this.db.prepare(`
      INSERT OR REPLACE INTO policy_events (id, project_id, run_id, platform, rule, mode, action, detail, occurred_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.projectId,
      record.runId ?? null,
      record.platform,
      record.rule,
      record.mode,
      record.action,
      record.detail,
      record.at,
    )
  }

  listPolicyEvents(limit = 100): PolicyEventRecord[] {
    return this.db.prepare(`
      SELECT id, project_id, run_id, platform, rule, mode, action, detail, occurred_at
      FROM policy_events ORDER BY occurred_at DESC LIMIT ?
    `).all(limit).map(row => ({
      id: String(row.id),
      projectId: String(row.project_id),
      runId: typeof row.run_id === 'string' ? row.run_id : undefined,
      platform: String(row.platform),
      rule: row.rule as PolicyEventRecord['rule'],
      mode: row.mode as PolicyEventRecord['mode'],
      action: row.action as PolicyEventRecord['action'],
      detail: String(row.detail),
      at: Number(row.occurred_at),
    }))
  }

  countRunsByStatus(status: RunStatus): number {
    return Number(this.db.prepare('SELECT COUNT(*) AS c FROM run_summaries WHERE status=?').get(status)?.c ?? 0)
  }

  countDegradedRuns(): number {
    return Number(this.db.prepare('SELECT COUNT(*) AS c FROM run_summaries WHERE degraded=1').get()?.c ?? 0)
  }

  event(value?: EventInput) {
    const id = Number(this.db.prepare('INSERT INTO events (run_id,body,occurred_at) VALUES (?,?,?)')
      .run(value?.runId ?? null, value ? JSON.stringify(value) : null, value?.at ?? Date.now()).lastInsertRowid)
    const update = { id, runId: value?.runId }
    if (this.insideTransaction) this.notifications.push(update)
    else this.updates.emit('update', update)
    return id
  }

  events(runId: string, after = 0): RunEvent[] {
    return this.db.prepare('SELECT id,body FROM events WHERE run_id=? AND id>? ORDER BY id')
      .all(runId, after).map(row => ({ ...JSON.parse(String(row.body)) as EventInput, id: Number(row.id) }))
  }

  updatesAfter(after: number, limit = 1000) {
    return this.db.prepare('SELECT id,run_id FROM events WHERE id>? ORDER BY id LIMIT ?').all(after, limit)
      .map(row => ({ id: Number(row.id), runId: typeof row.run_id === 'string' ? row.run_id : undefined }))
  }

  lastEventId() { return Number(this.db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM events').get()?.id ?? 0) }

  markSchedule(scheduleId: string, workflowId: string, at: number, reason: string, runId?: string) {
    return this.db.prepare('INSERT OR IGNORE INTO schedule_runs (schedule_id,workflow_id,at,reason,run_id) VALUES (?,?,?,?,?)')
      .run(scheduleId, workflowId, at, reason, runId ?? null).changes > 0
  }

  recordScheduleRun(scheduleId: string, at: number, runId: string) {
    this.db.prepare('UPDATE schedule_runs SET run_id=? WHERE schedule_id=? AND at=?').run(runId, scheduleId, at)
  }

  scheduleHistory(workflowId: string): ScheduleEntry[] {
    return this.db.prepare('SELECT at,reason,run_id FROM schedule_runs WHERE workflow_id=? ORDER BY at DESC LIMIT 25')
      .all(workflowId).map(row => ({ at: Number(row.at), reason: String(row.reason), ...(row.run_id ? { runId: String(row.run_id) } : {}) }))
  }

  close() { this.db.close() }
}
