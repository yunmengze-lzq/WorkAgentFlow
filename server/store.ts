import { EventEmitter } from 'node:events'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Mode, Run, RunEvent, RunStatus, ScheduleEntry } from '../shared/workbench.ts'

type Bucket = 'workflows' | 'versions' | 'runs' | 'agents' | 'skills' | 'schedules' | 'sessions' | 'outbox' | 'crew-plans' | 'builder-drafts' | 'assistant' | 'metadata' | 'research-assets' | 'research-analysis' | 'account-snapshots' | 'content-assets' | 'publish-jobs' | 'xhs-followups' | 'xhs-comment-inboxes' | 'browser-publish-jobs' | 'browser-preview-articles' | 'wechat-drafts' | 'wechat-followups'
type EventInput = Omit<RunEvent, 'id'>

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
    `)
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
  }

  list<T>(bucket: Bucket, limit = 300): T[] {
    return this.db.prepare('SELECT body FROM records WHERE bucket=? ORDER BY updated_at DESC, rowid ASC LIMIT ?')
      .all(bucket, limit).map(row => JSON.parse(String(row.body)) as T)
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
    return this.db.prepare(`SELECT id FROM records WHERE bucket='runs' AND json_extract(body,'$.status') IN (${statuses.map(() => '?').join(',')})`)
      .all(...statuses).map(row => String(row.id))
  }

  workflowRuns(ids: string[], limit: number, parentRunId?: string): Run[] {
    return this.db.prepare(`SELECT body FROM records WHERE bucket='runs' AND json_extract(body,'$.workflowId') IN (${ids.map(() => '?').join(',')})
      AND (? IS NULL OR json_extract(body,'$.input.parentRunId')=?) ORDER BY updated_at DESC LIMIT ?`)
      .all(...ids, parentRunId ?? null, parentRunId ?? null, limit).map(row => JSON.parse(String(row.body)) as Run)
  }

  delete(bucket: Bucket, id: string) { this.db.prepare('DELETE FROM records WHERE bucket=? AND id=?').run(bucket, id) }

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
