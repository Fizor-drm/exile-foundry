import type { Prices } from './market.ts'
import { concept } from './profiles.ts'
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

type JobName =
  | 'build_optimize_gear'
  | 'build_generate_start'
  | 'build_test_hypothesis'
  | 'build_eval_neighbors'
  | 'build_eval_uniques'
  | 'build_compare'
  | 'build_search_start'
export type Task = {
  [K in JobName]: {
    tool: K
    args: Input<K>
  }
}[JobName]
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
export function conceptKey(
  b: BuildState,
  index: Index,
  r: EngineResult,
  c?: Input<'build_generate_start'>['constraints'],
) {
  return hash(['concept', concept(b, index, r, c)])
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
    concept_key: conceptKey(t.state, index, t.result),
    details,
    gear_assumptions: Object.fromEntries(
      Object.entries(t.state.gear).map(([k, g]) => [
        k,
        {
          source: g.source,
          roll: g.roll,
          variant: g.variant,
          definition: g.definition,
          roll_policy: g.roll_policy,
        },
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
  prices: Prices
  budget: number
  deadline: number
  objective: string
  previous?: { other: string; xml: string }
  evaluations = 0
  completed = 0
  visits = 0
  cache_hits = 0
  reason: 'evaluation_budget' | 'time_budget' | 'round_budget' | null = null
  cancelled = false
  rows: Row[] = []
  rejected: unknown[] = []
  partial: Row[] = []
  details: Record<string, unknown> = {}
  constructor(
    index: Index,
    worker: SearchWorker,
    cache: Cache,
    source: BuildState,
    task: Task,
    prices: Prices,
  ) {
    this.prices = prices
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
  prepare(patch: Change, comparisonBase?: BuildState) {
    const state = structuredClone(comparisonBase ?? this.source)
    const profile = this.task.tool === 'build_generate_start' ? this.task.args.subprofile : undefined
    const scenario =
      profile === 'bosser'
        ? 'boss_sustained'
        : profile === 'mapper'
          ? 'mapping'
          : this.source.scenario === 'user_defined'
            ? 'baseline'
            : this.source.scenario
    const candidate: Change = comparisonBase
      ? structuredClone(patch)
      : {
          ...structuredClone(patch),
          config: { reset: true, scenario, conditions: [] },
        }
    apply(state, this.index, candidate)
    for (const [slot, piece] of Object.entries(candidate.gear ?? {})) {
      const hash = state.gear[slot]?.definition_hash
      if (piece.kind === 'unique' && hash) {
        piece.definition_hash = hash
        piece.origin = 'manual'
      }
    }
    return { candidate, state, key: evaluationKey(state, this.index.db.commit) }
  }
  async trial(
    patch: Change,
    label: unknown,
    final = false,
    comparisonBase?: BuildState,
  ): Promise<Trial | undefined> {
    this.guard()
    this.visits++
    if (!comparisonBase && patch.config?.conditions.length) {
      const omitted = (this.details.excluded_candidate_conditions ??= []) as unknown[]
      omitted.push({ label, conditions: patch.config.conditions })
    }
    try {
      const { candidate, state, key } = this.prepare(patch, comparisonBase)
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
        this.task.tool === 'build_search_start'
          ? this.task.args.limits
          : this.task.tool === 'build_generate_start'
            ? { ...this.task.args.constraints, allow_partial: this.task.args.allow_partial }
            : this.task.tool === 'build_optimize_gear'
              ? this.task.args.constraints
              : {},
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
