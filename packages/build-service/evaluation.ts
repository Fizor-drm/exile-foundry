import { createHash } from 'node:crypto'
import {
  defaults,
  Failure,
  type BuildState,
  type Calculator,
  type EngineResult,
  type Change,
  type Input,
} from './contracts.ts'
import type { Index } from '../data-index/index.ts'
import { apply } from './editor.ts'
import { write } from './codec.ts'
import { metrics, validate } from './validation.ts'

export type Task = {
  [K in 'build_eval_neighbors' | 'build_eval_uniques' | 'build_compare' | 'build_search_start']: {
    tool: K
    args: Input<K>
  }
}['build_eval_neighbors' | 'build_eval_uniques' | 'build_compare' | 'build_search_start']
export type SearchWorker = Calculator & { abort(): void }
function hash(value: unknown) {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest('hex')
}
export function evaluationKey(b: BuildState, commit: string, dataVersion = commit) {
  return hash([
    'evaluation',
    commit,
    dataVersion,
    { ...b, tree: b.tree.toSorted((a, c) => a.id - c.id) },
  ])
}
export function searchStateKey(key: string, limits: unknown) {
  return hash(['state', key, limits])
}
export function conceptKey(b: BuildState, index: Index) {
  return hash([
    'concept',
    b.class,
    b.ascendancy,
    b.groups[b.main - 1]?.gems.filter((g) => !index.gem(g.name).support).map((g) => g.name),
    Object.values(b.gear)
      .filter((g) => /Rarity: UNIQUE/i.test(g.raw))
      .map((g) => g.raw.split(/\r?\n/)[1])
      .sort(),
    b.tree
      .filter((n) => index.nodes.get(n.id)?.type === 'Keystone')
      .map((n) => n.id)
      .sort(),
  ])
}
export class Cache {
  private ttl: number
  constructor(ttl = 600000) {
    this.ttl = ttl
  }
  private rows = new Map<string, { until: number; result: EngineResult }>()
  get(k: string) {
    const row = this.rows.get(k)
    if (row && row.until > Date.now()) return row.result
    this.rows.delete(k)
  }
  put(k: string, result: EngineResult) {
    if (this.rows.size >= 256) this.rows.delete(this.rows.keys().next().value!)
    this.rows.set(k, { result, until: Date.now() + this.ttl })
  }
}
export type Trial = {
  state: BuildState
  candidate: Change
  result: EngineResult
  audit: ReturnType<typeof validate>
  key: string
}
export type Row = ReturnType<typeof summarize>
export function summarize(
  t: Trial,
  base: EngineResult,
  index: Index,
  details: Record<string, unknown> = {},
) {
  const delta = Object.fromEntries(
    Object.entries(t.result.stats).map(([k, v]) => [
      k,
      v == null || base.stats[k] == null ? null : v - base.stats[k],
    ]),
  )
  return {
    candidate: t.candidate,
    metrics: metrics(t.result),
    delta,
    issues: t.audit.issues,
    unsupported_mechanics: t.audit.unsupported_mechanics,
    concept_key: conceptKey(t.state, index),
    details,
    gear_assumptions: Object.fromEntries(
      Object.entries(t.state.gear).map(([k, g]) => [
        k,
        { source: g.source, roll: g.roll, variant: g.variant },
      ]),
    ),
  }
}
export class Halt extends Error {}
export class Evaluation {
  index: Index
  worker: SearchWorker
  cache: Cache
  source: BuildState
  task: Task
  budget: number
  deadline: number
  objective: string
  previous?: { other: string; xml: string }
  evaluations = 0
  completed = 0
  visits = 0
  cache_hits = 0
  reason: 'evaluation_budget' | 'time_budget' | null = null
  cancelled = false
  rows: Row[] = []
  rejected: unknown[] = []
  partial: Row[] = []
  details: Record<string, unknown> = {}
  constructor(index: Index, worker: SearchWorker, cache: Cache, source: BuildState, task: Task) {
    this.index = index
    this.worker = worker
    this.source = source
    this.task = task
    this.cache = task.args.reproducible ? new Cache(Infinity) : cache
    this.budget = task.args.evaluations ?? defaults.evaluations
    this.deadline = task.args.reproducible
      ? Infinity
      : performance.now() + (task.args.time_ms ?? defaults.normal_ms)
    this.objective = task.args.objective ?? 'CombinedDPS'
  }
  stats() {
    return {
      method: this.task.tool,
      optimality: 'best_of_evaluated',
      budget: this.budget,
      evaluations: this.evaluations,
      completed_recalculations: this.completed,
      visits: this.visits,
      cache_hits: this.cache_hits,
      truncated: !!this.reason,
      reason: this.reason,
      objective: this.objective,
      reproducible: !!this.task.args.reproducible,
    }
  }
  guard() {
    if (this.cancelled) throw new Halt()
    if (performance.now() >= this.deadline) this.reason = 'time_budget'
    if (this.reason) throw new Halt()
  }
  // Rebuild the preset. Caller-supplied source labels alone cannot establish a buff.
  prepare(patch: Change) {
    const state = structuredClone(this.source)
    const scenario = this.source.scenario === 'user_defined' ? 'baseline' : this.source.scenario
    const candidate: Change = {
      ...structuredClone(patch),
      config: { reset: true, scenario, conditions: [] },
    }
    apply(state, this.index, candidate)
    return { candidate, state, key: evaluationKey(state, this.index.db.commit) }
  }
  async trial(patch: Change, label: unknown, final = false): Promise<Trial | undefined> {
    this.guard()
    this.visits++
    if (patch.config?.conditions.length) {
      const omitted = (this.details.excluded_candidate_conditions ??= []) as unknown[]
      omitted.push({ label, conditions: patch.config.conditions })
    }
    try {
      const { candidate, state, key } = this.prepare(patch)
      let result = final ? undefined : this.cache.get(key)
      if (result) this.cache_hits++
      else {
        if (this.evaluations >= this.budget) {
          this.reason = 'evaluation_budget'
          throw new Halt()
        }
        const other = hash({ ...state, tree: undefined })
        const edit =
          !final &&
          this.previous?.other === other &&
          !Object.keys(state.gear).some((k) => k.startsWith('Jewel '))
        const xml = write(state, this.index)
        this.guard()
        this.evaluations++
        result = await this.worker.request({
          op: 'load',
          xml,
          previous: edit ? this.previous?.xml : undefined,
          tree: edit ? state.tree : undefined,
        })
        this.completed++
        this.guard()
        this.previous = { other, xml: result.xml }
        this.cache.put(key, result)
      }
      const audit = validate(
        state,
        result,
        this.index,
        final ? 'final' : 'search',
        this.task.tool === 'build_search_start' ? this.task.args.limits : {},
      )
      return { candidate, state, key, result, audit }
    } catch (e) {
      this.guard()
      if (e instanceof Failure) this.rejected.push({ label, ...e.fault })
      else if (e instanceof Error && e.message === 'engine_invalid_input')
        this.rejected.push({ label, code: 'invalid_item', reason: String(e.cause) })
      else throw e
    }
  }
  rank() {
    const k = this.objective
    this.rows.sort((a, b) => (b.delta[k] ?? -Infinity) - (a.delta[k] ?? -Infinity))
  }
}
