import { randomUUID } from 'node:crypto'
import { check, Failure, type BuildState, type Reference, type Fault } from './contracts.ts'
import type { Index } from '../data-index/index.ts'
import { Cache, Evaluation, Halt, type Task, type SearchWorker } from './evaluation.ts'
import { run } from './search.ts'

type Source = { state: BuildState; reference: Reference }
type Job = {
  job_id: string
  doc: Source
  e: Evaluation
  status: 'running' | 'completed' | 'cancelled' | 'failed'
  error?: Fault
  expires: number
}
export class Jobs {
  private cache = new Cache()
  private records = new Map<string, Job>()
  private active?: Job
  private index: Index
  private worker: SearchWorker
  constructor(index: Index, worker: SearchWorker) {
    this.index = index
    this.worker = worker
  }
  start(task: Task, source: Source) {
    check(!this.active, 'job_already_running', 'One active search allowed', this.active?.job_id)
    const doc = structuredClone({ state: source.state, reference: source.reference })
    const e = new Evaluation(this.index, this.worker, this.cache, doc.state, task)
    const job: Job = { job_id: randomUUID(), doc, e, status: 'running', expires: Infinity }
    this.active = job
    if (this.records.size >= 16) this.records.delete(this.records.keys().next().value!)
    this.records.set(job.job_id, job)
    setImmediate(() => void this.execute(job))
    return this.read(job.job_id, 'job_status')
  }
  private async execute(job: Job) {
    const e = job.e
    const timer = Number.isFinite(e.deadline)
      ? setTimeout(
          () => {
            e.reason = 'time_budget'
            this.worker.abort()
          },
          Math.max(0, e.deadline - performance.now()),
        )
      : undefined
    try {
      await run(e)
      if (!e.reason && e.evaluations >= e.budget) e.reason = 'evaluation_budget'
    } catch (err) {
      if (!(err instanceof Halt) && !e.cancelled && !e.reason) {
        job.status = 'failed'
        job.error =
          err instanceof Failure
            ? err.fault
            : new Failure(err instanceof Error ? err.message : 'engine_crashed', 'Search failed').fault
      }
    } finally {
      clearTimeout(timer)
      e.previous = undefined
      if (e.task.args.reproducible) e.cache = new Cache()
      if (e.cancelled) {
        job.status = 'cancelled'
        e.rows = []
        e.partial = []
        e.rejected = []
        e.details = {}
      } else if (job.status === 'running') job.status = 'completed'
      job.expires = Date.now() + 900000
      setTimeout(() => this.records.delete(job.job_id), 900000).unref()
      this.active = undefined
    }
  }
  shutdown() {
    if (this.active) {
      this.active.e.cancelled = true
      this.worker.abort()
    }
  }
  read(id: string, tool: 'job_status' | 'job_result' | 'job_cancel', partial = false) {
    const job = this.records.get(id)
    check(job && job.expires > Date.now(), 'job_not_found', id)
    if (tool === 'job_cancel' && job.status === 'running') this.shutdown()
    const { e, doc } = job
    const status = {
      job_id: id,
      status: e.cancelled ? 'cancelled' : job.status,
      ...e.stats(),
      error: job.error,
    }
    if (tool !== 'job_result' || e.cancelled) return { doc, data: status }
    check(partial || job.status !== 'running', 'job_not_finished', id)
    return {
      doc,
      data: {
        ...status,
        ...e.details,
        candidates: e.rows,
        preliminary: e.partial,
        unevaluable: e.rejected,
      },
    }
  }
}
