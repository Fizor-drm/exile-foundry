import { randomUUID } from 'node:crypto'
import { check, Failure, type BuildState, type Reference, type Fault } from './contracts.ts'
import type { Index } from '../data-index/index.ts'
import { Cache, Evaluation, Halt, type Task, type SearchWorker } from './evaluation.ts'
import type { PriceBook } from './market.ts'
import { run } from './search.ts'

type Source = { state: BuildState; reference: Reference }
type Job = {
  job_id: string
  doc: Source
  e: Evaluation
  status: 'running' | 'completed' | 'cancelled' | 'failed'
  error?: Fault
  expires: number
  continued?: boolean
}
export class Jobs {
  private cache = new Cache()
  private records = new Map<string, Job>()
  private active?: Job
  private index: Index
  private worker: SearchWorker
  private book: PriceBook
  constructor(index: Index, worker: SearchWorker, book: PriceBook) {
    this.book = book
    this.index = index
    this.worker = worker
  }
  start(task: Task, source: Source) {
    check(!this.active, 'job_already_running', 'One active search allowed', this.active?.job_id)
    if (task.tool === 'build_generate_start') {
      const a = task.args
      check(
        a.profile === 'strongest'
          ? !!a.equipment_budget && !!a.subprofile
          : !a.equipment_budget && !a.subprofile && !a.gear_options && !a.allow_partial,
        'invalid_input',
        'strongest requires equipment_budget and subprofile; pricing options are exclusive to strongest',
      )
    }
    const doc = structuredClone({ state: source.state, reference: source.reference })
    const e = new Evaluation(
      this.index.snapshot(),
      this.worker,
      this.cache,
      doc.state,
      task,
      this.book.snapshot(),
    )
    if (task.tool === 'build_generate_start' && task.args.continue_from) {
      const id = task.args.continue_from
      const previous = this.records.get(id)
      check(
        previous && previous.expires > Date.now() && previous.e.task.tool === 'build_generate_start',
        'job_not_found',
        id,
      )
      check(previous.status === 'completed', 'job_not_finished', id)
      check(
        previous.doc.reference.build_id === doc.reference.build_id &&
          previous.doc.reference.revision === doc.reference.revision,
        'revision_conflict',
        id,
      )
      const prev = previous.e
      check(
        prev.task.tool === 'build_generate_start' &&
          prev.task.args.profile === task.args.profile &&
          !!prev.task.args.reproducible === !!task.args.reproducible,
        'invalid_input',
        'Continue the same profile and timing mode',
      )
      const rounds = (prev.details.rounds as unknown[] | undefined)?.length ?? 0
      const consumed = Number(prev.details.prior_rounds ?? 0) + rounds
      check(
        !previous.continued &&
          consumed < 5 &&
          prev.evaluations < prev.budget &&
          !prev.reason?.startsWith('time'),
        'constraints_unsatisfiable',
        'Iteration budget exhausted or already continued',
      )
      check(
        prev.task.args.subprofile === task.args.subprofile &&
          JSON.stringify(prev.task.args.equipment_budget) === JSON.stringify(task.args.equipment_budget),
        'invalid_input',
        'Preserve equipment budget and subprofile',
      )
      e.prices = prev.prices
      e.index = prev.index
      e.budget = prev.budget
      e.evaluations = prev.evaluations
      e.completed = prev.completed
      e.visits = prev.visits
      e.cache_hits = prev.cache_hits
      e.deadline = Math.min(
        e.deadline,
        performance.now() + Number(prev.details.remaining_ms ?? Infinity),
      )
      e.details.prior_rounds = consumed
      task.args.rounds = Math.min(task.args.rounds ?? 2, 5 - consumed)
      previous.continued = true
    }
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
      if (e.task.tool === 'build_generate_start' && Number.isFinite(e.deadline))
        e.details.remaining_ms = Math.max(0, e.deadline - performance.now())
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
