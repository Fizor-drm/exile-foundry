import { generate } from './generation.ts'
import { testHypothesis } from './evidence.ts'
import { check, defaults, Failure, type BuildState, type Change, type Input } from './contracts.ts'
import { apply } from './editor.ts'
import { validate, metrics } from './validation.ts'
import { Evaluation, conceptKey, searchStateKey, summarize, type Trial, type Row } from './evaluation.ts'
import type { Index, Passive } from '../data-index/index.ts'

function nearby(state: BuildState, index: Index) {
  const allocated = new Set(state.tree.map((n) => n.id))
  const queue = state.tree.filter((n) => !n.set).map((n) => n.id)
  const distance = new Map(queue.map((id) => [id, 0]))
  const nodes: Passive[] = []
  for (const id of queue) {
    for (const next of index.nodes.get(id)!.links) {
      const n = index.nodes.get(next)!
      if (
        allocated.has(next) ||
        distance.has(next) ||
        !['Normal', 'Notable', 'Socket', 'Keystone'].includes(n.type)
      )
        continue
      distance.set(next, distance.get(id)! + 1)
      queue.push(next)
      nodes.push(n)
    }
  }
  return { nodes, distance }
}
function pathNode(n: Passive) {
  return ['Notable', 'Keystone'].includes(n.type)
}
function pareto(rows: Row[]) {
  const axes = rows.map(({ metrics: m }) => [
    m.offence.combined_dps,
    m.defence.ehp,
    m.speed.actions_per_second,
    m.price,
    m.operations,
    m.eccentricity,
  ])
  const labels = ['combined_dps', 'ehp', 'actions_per_second', 'price', 'operations', 'eccentricity']
  const comparable = labels.map((_, i) => axes.every((a) => a[i] != null))
  const front = axes.flatMap((a, i) =>
    axes.some(
      (b) =>
        b.every((x, j) => !comparable[j] || x! >= a[j]!) &&
        b.some((x, j) => comparable[j] && x! > a[j]!),
    )
      ? []
      : [i],
  )
  return { pareto_indices: front, incomparable_axes: labels.filter((_, i) => !comparable[i]) }
}
function categories(slot: string) {
  if (/^Ring [123]$/.test(slot)) return ['ring']
  if (slot.startsWith('Weapon 1'))
    return ['bow', 'crossbow', 'mace', 'spear', 'staff', 'sceptre', 'talisman', 'wand']
  if (slot.startsWith('Weapon 2'))
    return ['shield', 'quiver', 'focus', 'mace', 'sceptre', 'wand', 'spear']
  if (slot.startsWith('Flask ')) return ['flask']
  if (slot.startsWith('Jewel ')) return ['jewel']
  return [slot === 'Body Armour' ? 'body' : slot.toLowerCase()]
}
async function uniques(e: Evaluation, base: Trial, a: Input<'build_eval_uniques'>) {
  check(
    (e.index.db.slots.includes(a.slot) && !a.slot.includes('Jewel Socket')) ||
      (/^Jewel [1-9]\d*$/.test(a.slot) &&
        base.state.tree.some(
          (n) => n.id === Number(a.slot.slice(6)) && e.index.nodes.get(n.id)?.type === 'Socket',
        )),
    'invalid_slot',
    a.slot,
  )
  const cats = categories(a.slot)
  const roll = a.roll ?? defaults.roll
  const all = e.index.db.uniques.filter(
    (u) =>
      cats.includes(u.category) ||
      (u.category === 'generated' &&
        cats.some((c) =>
          c === 'jewel'
            ? /Diamond/.test(u.base)
            : c === 'ring'
              ? /Signet/.test(u.base)
              : c === 'body' && /Ringmail/.test(u.base),
        )),
  )
  const items =
    a.scope === 'all'
      ? all
      : all.filter(
          (u) =>
            (!a.names || a.names.includes(u.name) || a.names.includes(u.id)) &&
            (!a.category || u.category === a.category) &&
            (!u.level || u.level <= base.state.level),
        )
  if (a.scope === 'filtered')
    for (const requested of a.names ?? []) {
      const u = e.index.db.uniques.find((u) => u.id === requested || u.name === requested)
      if (!u || !items.includes(u))
        e.rejected.push({
          label: requested,
          code: !u ? 'unknown_unique' : !all.includes(u) ? 'invalid_slot' : 'static_filter',
        })
    }
  const info = {
    scope: a.scope,
    slot: a.slot,
    total: all.length,
    selected: items.length,
    attempted: 0,
    roll,
    price: null,
    price_source: null,
    price_count: 0,
    price_depends_on_roll: true,
  }
  e.details.unique = info
  for (const u of items) {
    const label = { name: u.name, id: u.id }
    if (!u.searchable) {
      e.rejected.push({ label, code: 'unsupported_mechanics', reason: 'generated' })
      info.attempted++
      continue
    }
    const t = await e.trial(
      { gear: { [a.slot]: { kind: 'unique', name: u.id, roll, variant: a.variant } } },
      label,
    )
    info.attempted++
    if (!t) continue
    if (t.audit.issues.length) {
      e.rejected.push({
        label,
        issues: t.audit.issues,
        unsupported_mechanics: t.audit.unsupported_mechanics,
      })
      continue
    }
    e.rows.push(
      summarize(t, base.result, e.index, {
        ...label,
        roll,
        variant: t.state.gear[a.slot].variant,
        price: null,
        price_source: null,
        price_count: 0,
      }),
    )
    e.rank()
  }
}
export async function run(e: Evaluation) {
  const task = e.task
  if (task.tool === 'build_test_hypothesis') return testHypothesis(e, task.args)
  const base = await e.trial({}, 'baseline')
  check(base, 'constraints_unsatisfiable', 'Invalid source', e.rejected)
  e.details.baseline = metrics(base.result)
  e.details.scenario = base.state.scenario
  e.details.excluded_conditions = e.source.conditions.filter(
    (c) => !base.state.conditions.some((x) => x.key === c.key && x.value === c.value),
  )
  e.details.custom_modifiers_excluded = !!e.source.customMods
  if (task.tool === 'build_optimize_gear')
    return generate(
      e,
      base,
      { ...task.args, profile: 'strongest', subprofile: 'balanced', rounds: 1 },
      moves,
    )
  if (task.tool === 'build_generate_start') return generate(e, base, task.args, moves)
  if (task.tool === 'build_search_start') return explore(e, base, task.args)
  if (task.tool === 'build_eval_uniques') return uniques(e, base, task.args)
  if (task.tool === 'build_compare') {
    for (const [i, c] of task.args.candidates.entries()) {
      const t = await e.trial(c, i)
      if (t) {
        if (t.audit.issues.length || t.audit.unsupported_mechanics.length)
          e.rejected.push({
            label: i,
            issues: t.audit.issues,
            unsupported_mechanics: t.audit.unsupported_mechanics,
          })
        else e.rows.push(summarize(t, base.result, e.index, { input_index: i }))
        Object.assign(e.details, pareto(e.rows))
      }
    }
    return
  }
  const { mode, targets, auto_attribute } = task.args
  const { distance, nodes } = nearby(base.state, e.index)
  const ids = targets ?? nodes.map((n) => n.id)
  for (const id of ids) {
    const n = e.index.nodes.get(id),
      d = distance.get(id)
    const frontier = mode !== 'path' && d === 1
    if (!n || !d || (!frontier && (mode === 'frontier' || !pathNode(n)))) {
      if (targets) e.rejected.push({ label: id, code: n ? 'invalid_node' : 'unknown_node_id' })
      continue
    }
    const t = await e.trial({ tree: { action: 'add', nodes: [{ id }], auto_attribute } }, id)
    if (!t) continue
    const path = t.state.tree.slice(base.state.tree.length)
    e.rows.push(summarize(t, base.result, e.index, { id, kind: frontier ? 'frontier' : 'path', path }))
    e.rank()
  }
}

type Seed = Input<'build_search_start'>
function replaceTree(t: Trial, b: BuildState): Change {
  return {
    ...t.candidate,
    tree: {
      action: 'replace',
      weapon_set: b.weapon_set,
      nodes: b.tree.map(({ id, set, attribute }) => ({ id, set, attribute })),
    },
  }
}
function* moves(t: Trial, index: Index, a: Seed | Input<'build_generate_start'>) {
  const b = t.state
  const { nodes, distance } = nearby(b, index)
  const need = t.audit.issues.find((i) => i.code === 'attribute_requirement_unmet')
  const attribute =
    need?.context === 'Dex' ? 'Dexterity' : need?.context === 'Int' ? 'Intelligence' : 'Strength'
  function add(n: Passive, remove?: number) {
    const next = structuredClone(b)
    try {
      if (remove) apply(next, index, { tree: { action: 'remove', nodes: [{ id: remove }] } })
      apply(next, index, { tree: { action: 'add', nodes: [{ id: n.id }], auto_attribute: attribute } })
      return replaceTree(t, next)
    } catch (err) {
      if (!(err instanceof Failure)) throw err
    }
  }
  if (need) {
    const n = nodes.find((n) => n.attribute)
    if (n) yield { patch: add(n), kind: 'attribute_path' }
  }
  for (const gear of a.repair_gear ?? [])
    yield { patch: { ...t.candidate, gear: { ...t.candidate.gear, ...gear } }, kind: 'equipment' }
  if (t.audit.issues.length)
    for (const d of ('downgrades' in a ? a.downgrades : undefined) ?? []) {
      const g = b.groups[d.group - 1]?.gems[d.gem - 1]
      if (g && d.to < g.level)
        yield {
          patch: { ...t.candidate, downgrades: [...(t.candidate.downgrades ?? []), d] },
          kind: 'explicit_gem_downgrade',
        }
    }
  const normal = t.audit.points.normal
  const available = normal.budget === null ? Infinity : normal.budget - normal.used
  const paths = nodes.filter((n) => pathNode(n) && (n.ascendancy || distance.get(n.id)! <= available)),
    frontier = nodes.filter((n) => distance.get(n.id) === 1)
  const leaves = b.tree.filter((n) => {
    const p = index.nodes.get(n.id)!
    return (
      !n.set &&
      !p.type.endsWith('Start') &&
      !b.gear['Jewel ' + n.id] &&
      p.links.filter((id) => b.tree.some((x) => x.id === id)).length === 1
    )
  })
  for (let i = 0; i < Math.max(paths.length, frontier.length); i++) {
    if (paths[i]) yield { patch: add(paths[i]), kind: 'path' }
    if (frontier[i]) {
      if (leaves.length) {
        const leaf = leaves[i % leaves.length].id
        const alternative = frontier.filter((n) =>
          n.links.some((id) => id !== leaf && b.tree.some((x) => x.id === id)),
        )
        if (alternative.length)
          yield { patch: add(alternative[(i + 1) % alternative.length], leaf), kind: 'reallocate' }
      }
      if (available > 0 || frontier[i].ascendancy) yield { patch: add(frontier[i]), kind: 'frontier' }
    }
  }
}
async function explore(e: Evaluation, base: Trial, a: Seed) {
  const seen = new Set<string>()
  const pool: Trial[] = []
  const ops: Record<string, number> = {}
  const history: unknown[] = []
  e.details.stages = ops
  e.details.repairs = history
  e.details.seeds = a.seeds ?? []
  const reserve = () =>
    Math.max(
      1,
      Math.min(
        3,
        new Set(pool.map((t) => conceptKey(t.state, e.index, t.result))).size,
        Math.floor(e.budget / 3),
      ),
    )
  const remaining = () => e.budget - e.evaluations > reserve()
  const penalty = (t: Trial) => t.audit.issues.reduce((n, i) => n + (i.missing ?? Infinity), 0)
  const rank = (x: Trial, y: Trial) =>
    penalty(x) - penalty(y) ||
    (y.result.stats[e.objective] ?? -Infinity) - (x.result.stats[e.objective] ?? -Infinity)
  const streams = new Map<Trial, ReturnType<typeof moves>>()
  const spent = new Map<Trial, number>()
  const depth = new Map<Trial, number>()
  const accept = (t: Trial, level: number) => {
    pool.push(t)
    streams.set(t, moves(t, e.index, a))
    spent.set(t, 0)
    depth.set(t, level)
    pool.sort(rank)
    e.partial = pool.slice(0, 3).map((x) => summarize(x, base.result, e.index, { verified: false }))
  }
  async function visit(patch: Change, kind: string, level = 0) {
    e.guard()
    let key
    try {
      key = searchStateKey(e.prepare(patch).key, a.limits)
    } catch (err) {
      if (!(err instanceof Failure)) throw err
      e.rejected.push({ label: kind, ...err.fault })
      return
    }
    if (seen.has(key)) return
    seen.add(key)
    ops[kind] = (ops[kind] ?? 0) + 1
    const t = await e.trial(patch, kind)
    if (t) {
      accept(t, level)
      if (
        t.audit.issues.length ||
        ['attribute_path', 'equipment', 'explicit_gem_downgrade'].includes(kind)
      )
        history.push({ kind, issues: t.audit.issues, downgrades: patch.downgrades })
    }
  }
  const seeds = a.seeds?.length ? a.seeds : [{}]
  for (const patch of seeds) {
    if (!remaining() && pool.length) break
    await visit(patch, 'preliminary')
  }
  // Weighted round robin. Re-rank on each trial, with a larger share for better states.
  // Keep a fully verified leader available if the deadline interrupts detailed exploration.
  let checkpoint = e.deadline - (a.time_ms ?? defaults.normal_ms) / 3
  let attempts = 0
  while (remaining() && streams.size) {
    e.guard()
    if (performance.now() >= checkpoint) {
      checkpoint = Infinity
      await verifyLeaders(true)
      if (!remaining()) break
    }
    const active = pool.filter((t) => streams.has(t))
    const cost = (t: Trial, i: number) =>
      spent.get(t)! * (1 + i / active.length) +
      depth.get(t)! * 3.5 +
      (penalty(t) > 0 && penalty(active[0]) === 0 ? 4 : 0)
    const parent =
      active[active.reduce((best, t, i) => (cost(t, i) < cost(active[best], best) ? i : best), 0)]
    const move = streams.get(parent)!.next()
    if (move.done) {
      streams.delete(parent)
      continue
    }
    spent.set(parent, spent.get(parent)! + 1)
    if (move.value.patch) await visit(move.value.patch, move.value.kind, depth.get(parent)! + 1)
    if (++attempts % 32 === 0) await new Promise<void>((resolve) => setImmediate(resolve))
  }
  await verifyLeaders(false)
  if (streams.size && e.evaluations >= e.budget) e.reason = 'evaluation_budget'
  e.details.visited_states = seen.size

  async function verifyLeaders(checkpoint: boolean) {
    const concepts = new Set<string>()
    for (const t of pool) {
      e.guard()
      if (e.evaluations >= e.budget) break
      const concept = conceptKey(t.state, e.index, t.result)
      if (concepts.has(concept)) continue
      try {
        validate(t.state, t.result, e.index, 'final', a.limits)
      } catch (err) {
        if (!(err instanceof Failure)) throw err
        e.rejected.push({ label: 'final', ...err.fault })
        continue
      }
      const final = await e.trial(t.candidate, 'verify', true)
      if (final) {
        concepts.add(concept)
        const row = summarize(final, base.result, e.index, {
          verified: true,
          method: final.result.method,
        })
        const old = e.rows.findIndex((r) => r.concept_key === concept)
        if (old === -1) e.rows.push(row)
        else if ((row.delta[e.objective] ?? -Infinity) > (e.rows[old].delta[e.objective] ?? -Infinity))
          e.rows[old] = row
        e.rank()
        if (checkpoint) return
      }
    }
  }
}
