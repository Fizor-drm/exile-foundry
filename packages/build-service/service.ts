import { resolveManual } from '../data-index/manual.ts'
import { PriceBook } from './market.ts'
import { Jobs } from './jobs.ts'
import type { SearchWorker } from './evaluation.ts'
import { randomUUID } from 'node:crypto'
import {
  check,
  Failure,
  schemas,
  defaults,
  type BuildState,
  type Calculator,
  type Change,
  type EngineResult,
  type Envelope,
  type Input,
  type MarketCapability,
  type Reference,
  type Reply,
  type Tool,
} from './contracts.ts'
import { apply, create, structural } from './editor.ts'
import { read, write } from './codec.ts'
import { validate, metrics } from './validation.ts'
import { exportBuild } from './export.ts'
import type { Index } from '../data-index/index.ts'

type Document = { state: BuildState; reference: Reference; cache: EngineResult }
type Snapshot = Document & { snapshot_id: string; name: string }
type Command = { [K in Tool]: { tool: K; args: Input<K> } }[Tool]
export class Service {
  private documents = new Map<string, Document>()
  private snapshots = new Map<string, Snapshot>()
  private index: Index
  private worker: Calculator
  private market: MarketCapability
  private jobs?: Jobs
  private book: PriceBook
  shutdown() {
    this.jobs?.shutdown()
  }
  constructor(
    index: Index,
    worker: Calculator,
    market: MarketCapability,
    search?: SearchWorker,
    book = new PriceBook(),
  ) {
    this.book = book
    if (search) this.jobs = new Jobs(index, search, book)
    this.index = index
    this.worker = worker
    this.market = market
  }
  private envelope(b?: BuildState): Envelope {
    return {
      patch: '1.0',
      league: b?.league ?? null,
      pob_version: this.index.db.commit,
      config_scenario: b?.scenario ?? null,
      gear_assumptions: {
        roll_policy:
          'unique percentile ' +
          defaults.roll +
          ' unless specified, manual and imported values as supplied',
        slots: Object.fromEntries(
          Object.entries(b?.gear ?? {}).map(
            ([k, { source, roll, variant, definition, roll_policy }]) => [
              k,
              { source, roll, variant, definition, roll_policy },
            ],
          ),
        ),
      },
      price: null,
      price_source: null,
      prices_as_of: null,
    }
  }
  private current(ref: Reference) {
    const doc = this.documents.get(ref.build_id)
    check(doc, 'build_not_found', ref.build_id)
    check(
      doc.reference.revision === ref.revision,
      'revision_conflict',
      'Reload current revision',
      doc.reference,
    )
    return doc
  }
  async call(tool: string, input: unknown): Promise<Reply> {
    let doc: Document | undefined
    try {
      check(Object.hasOwn(schemas, tool), 'unknown_tool', tool)
      const parsed = schemas[tool as Tool].safeParse(input)
      check(parsed.success, 'invalid_input', 'Input schema mismatch', parsed.error?.issues)
      const cmd = { tool, args: parsed.data } as Command
      if ('build_id' in cmd.args) {
        doc = this.documents.get(cmd.args.build_id)
        check(doc, 'build_not_found', cmd.args.build_id)
        if ('revision' in cmd.args) this.current(cmd.args as Reference)
      }
      const result = await this.execute(cmd, doc)
      const view = result.doc ?? doc
      const provenance = this.envelope(view?.state)
      if (
        tool === 'job_result' &&
        result.data &&
        typeof result.data === 'object' &&
        'prices_as_of' in result.data
      ) {
        const job = result.data as { prices_as_of: string; scenario: string }
        provenance.prices_as_of = job.prices_as_of
        provenance.config_scenario = job.scenario
      }
      if (tool === 'build_price_register' || tool === 'build_price_check') {
        const q = result.data as NonNullable<ReturnType<ReturnType<PriceBook['snapshot']>['quote']>>
        Object.assign(provenance, {
          price: q.price,
          price_source: q.source,
          prices_as_of: q.registered_at,
        })
      }
      return structuredClone({
        ok: true,
        provenance,
        reference: view?.reference,
        data: result.data,
      })
    } catch (e) {
      const message = e instanceof Error ? e.message : 'unknown'
      const failure =
        e instanceof Failure
          ? e
          : new Failure(message.startsWith('engine_') ? message : 'invalid_build', message)
      const current = doc && this.documents.get(doc.reference.build_id)
      return structuredClone({
        ok: false,
        error: failure.fault,
        reference: current?.reference,
        provenance: this.envelope(current?.state),
      })
    }
  }
  private async execute(
    cmd: Command,
    doc?: Document,
  ): Promise<{ doc?: Pick<Document, 'state' | 'reference'>; data: unknown }> {
    const { tool, args } = cmd
    const index = this.index
    if ('patch' in args) check(args.patch === '1.0', 'unsupported_patch', String(args.patch))
    switch (tool) {
      case 'build_search_mechanics':
        return { data: index.mechanics.search(args) }
      case 'build_find_synergies':
        return { data: index.mechanics.chain(args) }
      case 'build_optimize_gear':
      case 'build_generate_start':
      case 'build_test_hypothesis':
      case 'build_eval_neighbors':
      case 'build_eval_uniques':
      case 'build_compare':
      case 'build_search_start':
        check(this.jobs, 'engine_crashed', 'Search worker not configured')
        return this.jobs.start(cmd, doc!)
      case 'job_result':
      case 'job_cancel':
      case 'job_status':
        check(this.jobs, 'job_not_found', args.job_id)
        return this.jobs.read(args.job_id, tool, tool === 'job_result' && args.partial)
      case 'build_search':
        return { data: index.search(args) }
      case 'build_replace_unique': {
        const { name, ...definition } = args
        return { data: index.manual.define(definition, index, true, name) }
      }
      case 'build_unique_history':
        return { data: index.manual.history(args.name) }
      case 'build_define_unique': {
        const item = index.manual.define(args, index)
        return {
          data: { ...item, default_origin: resolveManual(index, item.name) ? 'manual' : 'bundled' },
        }
      }
      case 'build_unique_info': {
        const manual = resolveManual(index, args.name, args.origin)
        if (manual) return { data: manual }
        return {
          data: { ...index.unique(args.name), origin: 'bundled', price: null, price_source: null },
        }
      }
      case 'build_market_capability':
        return { data: this.market }
      case 'build_exchange_next':
        check(this.market.currency_exchange, 'market_unavailable', 'Currency Exchange disabled')
        return { data: await this.book.advance() }
      case 'build_price_register':
        return { data: this.book.register(args) }
      case 'build_price_check': {
        const quote = this.book.snapshot().quote(args)
        if (quote) return { data: quote }
        throw new Failure(
          'market_unavailable',
          'Equipment prices unavailable',
          { price: null },
          [],
          'Register a price with build_price_register',
        )
      }
      case 'build_snapshot_create': {
        const snapshot_id = randomUUID()
        this.snapshots.set(snapshot_id, { ...doc!, name: args.name, snapshot_id })
        return { data: { snapshot_id, name: args.name } }
      }
      case 'build_snapshot_list':
        return {
          data: [...this.snapshots.values()]
            .filter((v) => v.reference.build_id === args.build_id)
            .map(({ reference, name, snapshot_id }) => ({ reference, name, snapshot_id })),
        }
      case 'build_stats':
      case 'build_audit':
      case 'build_export': {
        const b = doc!.state
        const result = await this.worker.request({
          op: 'load',
          xml: write(b, index),
          guide: tool === 'build_export' && args.format === 'build',
        })
        const audit = validate(b, result, index, 'interactive')
        if (tool === 'build_export')
          return {
            data: {
              ...exportBuild(args.format, b, result, index),
              unsupported_mechanics: audit.unsupported_mechanics,
              calculation_scope: audit.calculation_scope,
            },
          }
        return { data: tool === 'build_audit' ? audit : { metrics: metrics(result), audit, state: b } }
      }
    }
    let b: BuildState
    let previous: string | undefined
    if (tool === 'build_create') b = create(args, index)
    else if (tool === 'build_import') b = read(args, index)
    else if (tool === 'build_snapshot_restore') {
      const snap = this.snapshots.get(args.snapshot_id)
      check(snap && snap.reference.build_id === args.build_id, 'snapshot_not_found', args.snapshot_id)
      b = structuredClone(snap.state)
    } else {
      b = structuredClone(doc!.state)
      let change: Change
      switch (tool) {
        case 'build_set_tree':
          change = { tree: args }
          break
        case 'build_set_skills':
          change = { skills: args }
          break
        case 'build_set_gear':
          change = { gear: args.gear }
          break
        case 'build_set_config':
          change = { config: args }
          break
        case 'build_apply_candidate':
          change = args.candidate
          break
      }
      apply(b, index, change)
      if (
        tool === 'build_set_tree' &&
        args.weapon_set === undefined &&
        !Object.keys(b.gear).some((k) => k.startsWith('Jewel '))
      )
        previous = doc!.cache.xml
    }
    structural(b, index)
    const result = await this.worker.request({
      op: 'load',
      xml: write(b, index),
      previous,
      tree: previous ? b.tree : undefined,
    })
    const audit = validate(b, result, index, 'interactive')
    // Recheck after awaiting the worker. Two clients may have submitted the same revision.
    if (doc) this.current(doc.reference)
    const reference = {
      build_id: doc?.reference.build_id ?? randomUUID(),
      revision: (doc?.reference.revision ?? 0) + 1,
    }
    const updated = { reference, state: b, cache: result }
    this.documents.set(reference.build_id, updated)
    return {
      doc: updated,
      data: {
        metrics: metrics(result),
        audit,
        method: result.method,
        tree: b.tree,
        conditions: b.conditions,
      },
    }
  }
}
