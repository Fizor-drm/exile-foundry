import { check, Failure, type Change, type Input } from './contracts.ts'
import { cost, floors, greedy, front, recommendation } from './optimization.ts'
import { apply } from './editor.ts'
import { conceptKey, Evaluation, searchStateKey, summarize, type Trial, type Row } from './evaluation.ts'
import { concept, controls, distance, inactive, type Concept } from './profiles.ts'
import { evidence, type Hypothesis } from './evidence.ts'
import { validate } from './validation.ts'
import type { Index } from '../data-index/index.ts'
type Args = Input<'build_generate_start'>
type Seed = NonNullable<Args['seeds']>[number]
type Move = (t: Trial, index: Index, a: Args) => Iterable<{ patch?: Change; kind: string }>
type Choice = { row: Row; features: Concept; dependency: number | null; novelty: number | null }
function lottery(e: Evaluation, seed: Seed, random: NonNullable<Args['random']>, next: () => number) {
  const pick = <T>(list: T[]) => list[Math.floor(next() * list.length)]
  const candidate = structuredClone(seed.candidate ?? {}) as Change
  if (random.uniques) {
    const u = pick(random.uniques)
    candidate.gear = { ...candidate.gear, [u.slot]: { kind: 'unique', name: u.name } }
  }
  if (random.keystones || random.attributes) {
    const state = e.prepare(candidate).state
    const nodes = []
    if (random.keystones) {
      const id = pick(random.keystones)
      check(e.index.nodes.get(id)?.type === 'Keystone', 'invalid_node', String(id))
      nodes.push({ id })
    }
    if (random.attributes) nodes.push(pick(random.attributes))
    apply(state, e.index, { tree: { action: 'add', nodes } })
    candidate.tree = {
      action: 'replace',
      weapon_set: state.weapon_set,
      nodes: state.tree.map(({ id, set, attribute }) => ({ id, set, attribute })),
    }
  }
  return { ...seed, candidate }
}
function automatic(t: Trial, index: Index): Hypothesis | undefined {
  const comparisons: Hypothesis['comparisons'] = []
  for (const [slot, g] of Object.entries(t.state.gear)) {
    if (/Rarity: UNIQUE/i.test(g.raw))
      comparisons.push({ kind: 'unique', label: slot, without: { gear: { [slot]: { kind: 'empty' } } } })
  }
  for (const n of t.state.tree)
    if (index.nodes.get(n.id)?.type === 'Keystone')
      comparisons.push({
        kind: 'keystone',
        label: String(n.id),
        without: { tree: { action: 'remove', nodes: [{ id: n.id }] } },
      })
  if (comparisons.length)
    return {
      hypothesis_id: 'ablation',
      interaction: 'Remove individual core items and keystones',
      required_conditions: [],
      comparisons,
    }
}
function diversify(choices: Choice[], a: Args) {
  const p = a.diversity ?? { target_concepts: 3, max_per_concept: 1, min_concept_distance: 0.1 }
  const k = a.objective ?? 'CombinedDPS'
  const sorted =
    a.profile === 'strongest'
      ? front(choices)
      : choices.toSorted(
          (x, y) =>
            (a.profile === 'eccentric'
              ? (y.dependency ?? -Infinity) - (x.dependency ?? -Infinity) ||
                (y.novelty ?? -Infinity) - (x.novelty ?? -Infinity)
              : 0) || (y.row.delta[k] ?? -Infinity) - (x.row.delta[k] ?? -Infinity),
        )
  const groups: Choice[][] = []
  for (const item of sorted) {
    const group = groups.find((g) => {
      const d = distance(item.features, g[0].features)
      return d === null || d === 0 || d < p.min_concept_distance
    })
    if (group) {
      if (group.length < p.max_per_concept) group.push(item)
    } else if (groups.length < p.target_concepts) groups.push([item])
  }
  return {
    concepts: groups.length,
    rows: groups.flatMap((g) => [g[0].row]).concat(groups.flatMap((g) => g.slice(1).map((x) => x.row))),
  }
}
export async function generate(e: Evaluation, base: Trial, a: Args, moves: Move) {
  const c = a.constraints ?? {}
  const eccentric = a.profile === 'eccentric'
  const strongest = a.profile === 'strongest'
  const optimize = e.task.tool === 'build_optimize_gear'
  const limits = strongest
    ? floors(base, a)
    : {
        min_resist: c.min_resist ?? 75,
        min_dps: c.min_dps ?? (eccentric ? Math.max(1, base.result.stats.CombinedDPS ?? 1) : 1),
        min_ehp: c.min_ehp ?? (eccentric ? Math.max(1, base.result.stats.TotalEHP ?? 1) : 1),
      }
  const rounds = a.rounds ?? 2
  const log: { round: number; attempted: number; verified: number }[] = []
  const unverified: Choice[] = []
  const choices: Choice[] = []
  const seen = new Set<string>()
  let value = a.random?.seed ?? 0
  const next = () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0
    return value / 4294967296
  }
  const seeds: Seed[] = a.seeds?.length
    ? a.seeds
    : base.state.groups.length || optimize
      ? [{}]
      : ['Fireball', 'Ice Nova', 'Arc'].map((name) => ({
          candidate: {
            skills: { main: 1, groups: [{ gems: [{ name: e.index.gem(name).id, level: 1 }] }] },
          },
        }))
  const reference = concept(base.state, e.index, base.result, c)
  Object.assign(e.details, {
    profile: a.profile,
    limits,
    round_limit: rounds,
    rounds: log,
    random_seed: a.random?.seed ?? null,
    declared_seeds: seeds,
  })
  let wave = seeds
  if (strongest) {
    Object.assign(e.details, {
      objective: optimize ? e.objective : a.subprofile,
      profile: optimize ? 'gear_optimization' : a.profile,
      subprofile: a.subprofile,
      equipment_budget: a.equipment_budget,
      prices_as_of: e.prices.as_of,
      price_policy: e.prices.policy,
      unverified: [],
      budget_verified: false,
      availability: null,
      limit_basis: {
        min_dps: c.min_dps == null ? 'source_pob' : 'specified',
        min_ehp: c.min_ehp == null ? 'source_pob' : 'specified',
        min_resist: c.min_resist == null ? 'default' : 'specified',
      },
    })
    if (a.gear_options) {
      const expanded: Seed[] = []
      for (const seed of seeds) {
        const start = seed.candidate ? await e.trial(seed.candidate, 'gear_seed') : base
        if (!start) continue
        const proposals = await greedy(e, start, a, floors(base, a))
        expanded.push(...proposals.map((candidate) => ({ ...seed, candidate })))
        if (e.details.gear_search_limited) break
      }
      wave = [...expanded, ...seeds]
    }
  }
  const reached = () => {
    if (e.evaluations >= e.budget) e.reason = 'evaluation_budget'
    e.guard()
  }
  for (let round = 1; round <= rounds; round++) {
    const record = { round, attempted: 0, verified: 0 }
    log.push(record)
    const parents: { t: Trial; seed: Seed }[] = []
    for (const input of wave) {
      reached()
      let seed: Seed
      try {
        seed = a.random && seeds.includes(input) ? lottery(e, input, a.random, next) : input
        const key = searchStateKey(e.prepare(seed.candidate ?? {}).key, seed.hypothesis)
        if (seen.has(key)) continue
        seen.add(key)
      } catch (error) {
        if (!(error instanceof Failure)) throw error
        e.rejected.push({ round, ...error.fault })
        continue
      }
      record.attempted++
      const patch = seed.candidate ?? {}
      const t = await e.trial(patch, { round })
      if (!t) continue
      parents.push({ t, seed })
      const op = controls(t.state, t.result, e.index, c)
      const weakness = {
        issues: t.audit.issues,
        resistances: t.audit.resistance_deficits,
        disabled: inactive(t.state, t.result),
      }
      const pricing = strongest ? cost(t.state, e.prices, a.equipment_budget!) : undefined
      const partial = summarize(t, base.result, e.index, {
        pricing,
        calculation_scope: t.audit.calculation_scope,
        round,
        verified: false,
        weakness,
        controls: op,
      })
      e.partial = [partial, ...e.partial.slice(0, 4)]
      const rejected = (reason: string) => e.rejected.push({ round, reason, weakness, controls: op })
      if (!t.state.groups.length) {
        rejected('missing_main_skill')
        continue
      }
      if (weakness.disabled.length) {
        rejected('disabled_equipment')
        continue
      }
      if (
        c.required_uniques?.some(
          (name) =>
            !Object.values(t.state.gear).some(
              (g) => /Rarity: UNIQUE/i.test(g.raw) && g.raw.split(/\r?\n/)[1] === name,
            ),
        ) ||
        c.excluded_keystones?.some((id) => t.state.tree.some((n) => n.id === id))
      ) {
        rejected('custom_constraint')
        continue
      }
      if (pricing && !pricing.budget_verified && (optimize || pricing.status !== 'price_unknown')) {
        e.rejected.push({ round, code: pricing.status, pricing })
        continue
      }
      if (a.profile === 'one_button') {
        if (
          op.mapping.operation_count === null ||
          op.boss.operation_count === null ||
          op.mapping.operation_count > (c.mapping_buttons ?? 1) ||
          op.boss.operation_count > (c.boss_buttons ?? c.mapping_buttons ?? 1)
        ) {
          rejected('operation_limit')
          continue
        }
        if (op.resource_sustain !== 'sustained') {
          rejected('resource_' + op.resource_sustain)
          continue
        }
      }
      try {
        validate(t.state, t.result, e.index, 'final', limits)
      } catch (err) {
        if (!(err instanceof Failure)) throw err
        e.rejected.push({
          round,
          ...err.fault,
          weakness,
          unsupported_mechanics: t.audit.unsupported_mechanics,
          calculation_scope: t.audit.calculation_scope,
        })
        continue
      }
      const verified = await e.trial(patch, { round, stage: 'verify' }, true)
      if (!verified) continue
      try {
        validate(verified.state, verified.result, e.index, 'final', limits)
      } catch (err) {
        if (!(err instanceof Failure)) throw err
        e.rejected.push({ round, ...err.fault })
        continue
      }
      const h = seed.hypothesis ?? (strongest ? undefined : automatic(verified, e.index))
      const proof = h ? await evidence(e, h, verified) : undefined
      const features = concept(verified.state, e.index, verified.result, c)
      const measured =
        proof?.comparisons.filter((v) => v.relative !== null && !v.intervention.with) ?? []
      // A decorative item may distinguish builds but must not earn novelty on its own.
      const noveltyFeatures = { ...features }
      if (!measured.some((v) => v.kind === 'unique' && v.contributes))
        noveltyFeatures.uniques = 'unknown'
      if (!measured.some((v) => v.kind === 'keystone' && v.contributes))
        noveltyFeatures.keystones = 'unknown'
      const novelty = distance(noveltyFeatures, reference)
      const dependency = measured.length
        ? Math.max(...measured.map((v) => (v.contributes ? v.relative! : 0)))
        : null
      const eccentricity = {
        rarity: null,
        rarity_reason: 'usage_data_unavailable',
        novelty,
        novelty_features: noveltyFeatures,
        novelty_basis:
          'concept distance from source v1; item and keystone axes require measured contribution',
        mechanical_dependency: dependency,
        dependency_basis: 'largest positive relative contribution above 1% versus ablated variant',
        data_version: e.index.db.commit,
      }
      const row = summarize(verified, base.result, e.index, {
        round,
        verified: true,
        method: verified.result.method,
        weakness,
        controls: op,
        features,
        evidence: proof ?? {
          hypothesis_id: null,
          status: 'inconclusive',
          comparisons: [],
          required_conditions: [],
          reason: 'no_declared_interaction_or_core',
        },
        eccentricity: eccentric ? eccentricity : undefined,
      })
      row.concept_key = conceptKey(verified.state, e.index, verified.result, c)
      row.metrics.operations = op.operation_count
      if (eccentric) row.metrics.eccentricity = eccentricity
      if (pricing) {
        row.metrics.price = pricing.total
        Object.assign(row.details, {
          pricing,
          calculation_scope: verified.audit.calculation_scope,
          recommendation: recommendation(
            verified,
            pricing,
            a.subprofile!,
            optimize ? e.objective : undefined,
          ),
        })
        if (!pricing.budget_verified) {
          unverified.push({ row, features, dependency, novelty })
          e.details.unverified = diversify(unverified, a).rows
          e.details.price_warning = 'price_unknown'
          continue
        }
        e.details.budget_verified = true
      }
      choices.push({ row, features, dependency, novelty })
      record.verified++
      const ranked = diversify(choices, a)
      e.rows = ranked.rows
      e.details.concepts = ranked.concepts
    }
    if (round === rounds) break
    wave = []
    for (const { t, seed } of parents) {
      const proposals = moves(t, e.index, a)
      let count = 0
      for (const move of proposals) {
        if (!move.patch) continue
        wave.push({ candidate: move.patch, hypothesis: seed.hypothesis })
        if (++count >= 4) break
      }
    }
    if (a.random) wave.unshift(...seeds)
    if (!wave.length) break
  }
  if (e.details.gear_search_limited) {
    e.reason = 'evaluation_budget'
    return
  }
  e.details.round_limit_reached = !optimize && log.length === rounds
  if (!optimize && log.length === rounds && e.evaluations < e.budget) e.reason = 'round_budget'
}
