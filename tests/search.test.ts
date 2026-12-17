import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { Pool, lock } from '../packages/engine-adapter/pool.ts'
import { catalog, type Index } from '../packages/data-index/index.ts'
import { Service } from '../packages/build-service/service.ts'
import { market, type Reference, type Tool } from '../packages/build-service/contracts.ts'
import { evaluationKey } from '../packages/build-service/evaluation.ts'
const pool = new Pool()
let index: Index, svc: Service
before(async () => {
  index = await catalog('.local', lock.commit, () => pool.interactive.request({ op: 'index' }))
  svc = new Service(index, pool.interactive, market, pool.search)
})
after(async () => {
  svc.shutdown()
  await pool.close()
})
async function call(tool: Tool, input: object, code?: string) {
  const r = await svc.call(tool, input)
  assert.equal(r.provenance.pob_version, lock.commit)
  if (code) {
    assert(!r.ok)
    assert.equal(r.error.code, code)
  } else if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r as { data: any; reference: Reference }
}
const create = async (known = true) =>
  (
    await call('build_create', {
      class: 'Sorceress',
      level: 85,
      ...(known ? { progression: { act: 1, quests: [], ascendancy_points: 0 } } : {}),
    })
  ).reference
const skills = { groups: [{ gems: [{ name: 'Fireball', level: 1 }] }], main: 1 }
const ready = async () => (await call('build_set_skills', { ...(await create()), ...skills })).reference
async function finish(job_id: string) {
  for (let i = 0; i < 1800; i++) {
    const r = await call('job_result', { job_id, partial: true })
    if (r.data.status !== 'running') {
      assert.equal(r.data.status, 'completed', JSON.stringify(r.data.error))
      return r.data
    }
    await wait(100)
  }
  assert.fail('job timed out')
}
async function job(tool: Tool, ref: Reference, args: object) {
  return finish((await call(tool, { ...ref, reproducible: true, ...args })).data.job_id)
}
test('jobs: immutable snapshot, partial, busy, interactive edit, conflict, cancellation, deadline', async () => {
  const ref = await ready()
  const { job_id } = (
    await call('build_eval_neighbors', { ...ref, mode: 'both', evaluations: 5, reproducible: true })
  ).data
  await call('job_result', { job_id }, 'job_not_finished')
  await call('job_status', { job_id: 'missing' }, 'job_not_found')
  await call('build_search_start', ref, 'job_already_running')
  const edit = await call('build_set_tree', { ...ref, action: 'add', nodes: [{ id: 4739 }] })
  const partial = await call('job_result', { job_id, partial: true })
  assert.equal(partial.data.status, 'running')
  assert.deepEqual(partial.reference, ref)
  const out = await finish(job_id)
  assert(out.candidates.length)
  await call(
    'build_apply_candidate',
    { ...ref, candidate: out.candidates[0].candidate },
    'revision_conflict',
  )
  const next = edit.reference
  const slow = (await call('build_search_start', { ...next, reproducible: true })).data.job_id
  await wait(35)
  await call('job_cancel', { job_id: slow })
  await wait(200)
  assert.equal((await call('job_result', { job_id: slow })).data.status, 'cancelled')
  const timed = await job('build_search_start', next, { time_ms: 10, reproducible: false })
  assert.equal(timed.reason, 'time_budget')
  assert(timed.truncated)
  assert.deepEqual((await call('build_stats', { build_id: ref.build_id })).reference, next)
})
test('§9 frontier and multi-node deltas equal actual application, state stays unchanged', async () => {
  const ref = await ready(),
    read = { build_id: ref.build_id }
  const start = await call('build_stats', read)
  const path = index.db.nodes.find(
    (n) => n.type === 'Notable' && !n.ascendancy && n.links.includes(18845),
  )
  const r = await job('build_eval_neighbors', ref, {
    mode: 'both',
    evaluations: 10,
    ...(path ? { targets: [4739, path.id] } : {}),
  })
  assert.deepEqual(await call('build_stats', read), start)
  assert(r.candidates.some((x: any) => x.details.kind === 'path' && x.details.path.length > 1))
  assert(r.candidates.some((x: any) => x.details.kind === 'frontier'))
  for (const row of r.candidates) {
    const v = await call('build_apply_candidate', { ...(await ready()), candidate: row.candidate })
    assert.deepEqual(v.data.metrics, row.metrics)
    assert.equal(
      row.delta.CombinedDPS,
      v.data.metrics.offence.combined_dps - start.data.metrics.offence.combined_dps,
    )
  }
})
test('§10 actual unique scope, roll, unknown prices and reasons', async () => {
  const ref = await ready()
  const r = await job('build_eval_uniques', ref, {
    slot: 'Ring 1',
    scope: 'filtered',
    names: ['Cracklecreep', 'Blackheart'],
    roll: 80,
  })
  assert.equal(r.unique.selected, 2)
  assert.equal(r.unique.attempted, 2)
  assert.equal(r.candidates.length + r.unevaluable.length, 2)
  const c = r.candidates.find((x: any) => x.details.name === 'Cracklecreep')
  assert(c, JSON.stringify(r.unevaluable))
  assert(c.unsupported_mechanics.length)
  assert.equal(c.details.roll, 80)
  assert.equal(c.details.price, null)
  assert.equal(c.details.price_count, 0)
  assert.equal(c.details.price_source, null)
  assert.deepEqual(
    (await call('build_apply_candidate', { ...(await ready()), candidate: c.candidate })).data.metrics,
    c.metrics,
  )
  const full = await job('build_eval_uniques', ref, {
    slot: 'Weapon 2',
    scope: 'filtered',
    category: 'focus',
  })
  assert(full.unique.selected > 0)
  assert.equal(full.unique.attempted, full.unique.selected)
  const rings = await job('build_eval_uniques', ref, { slot: 'Ring 1', scope: 'all' })
  assert.equal(rings.unique.total, 39)
  assert.equal(rings.unique.attempted, rings.unique.total)
  assert.equal(rings.candidates.length + rings.unevaluable.length, rings.unique.total)
  assert(rings.completed_recalculations > 2)
  assert(rings.unevaluable.some((v: any) => v.reason === 'generated'))
  const all = await job('build_eval_uniques', ref, { slot: 'Ring 1', scope: 'all', variant: 'invalid' })
  assert.equal(all.unique.attempted, all.unique.total)
  assert.equal(all.unevaluable.length, all.unique.total)
  assert(all.unevaluable.every((x: any) => x.code))
  assert.deepEqual((await call('build_stats', { build_id: ref.build_id })).reference, ref)
})
test('§11/12/33 staged full verification, deterministic despite primed cache, count-only cutoff', async () => {
  const ref = await ready()
  const args = {
    evaluations: 10,
    time_ms: 1,
    limits: { min_resist: 0 },
    seeds: [
      { tree: { action: 'add', nodes: [{ id: 4739 }] } },
      { tree: { action: 'add', nodes: [{ id: 30346 }] } },
    ],
  }
  const r = await job('build_search_start', ref, args)
  assert.equal(r.optimality, 'best_of_evaluated')
  assert.equal(r.evaluations, 10)
  assert(r.visits >= r.evaluations)
  assert(r.truncated)
  assert.equal(r.reason, 'evaluation_budget')
  assert.equal(r.stages.preliminary, 2)
  assert(r.stages.path && r.stages.reallocate && r.stages.frontier, JSON.stringify(r.stages))
  assert.equal(r.candidates[0]?.details.method, 'full', JSON.stringify(r.unevaluable).slice(0, 800))
  const warm = { ...args, reproducible: false, time_ms: 30000 }
  await job('build_search_start', ref, warm)
  assert((await job('build_search_start', ref, warm)).cache_hits > 0)
  const again = await job('build_search_start', ref, args)
  assert.deepEqual({ ...again, job_id: r.job_id }, r)
})
test('§26 spirit and attribute repair, disclosed downgrade, unknown progression barred', async () => {
  const ref = await ready()
  const common = { evaluations: 7, limits: { min_resist: 0 } }
  const r = await job('build_search_start', ref, {
    ...common,
    seeds: [
      {
        skills: { main: 1, groups: [...skills.groups, { gems: [{ name: 'Arctic Armour', level: 1 }] }] },
      },
    ],
    repair_gear: [{ Amulet: { kind: 'template', base: 'Gold Amulet', mods: ['+35 to Spirit'] } }],
  })
  assert.equal(r.repairs[0].issues[0].code, 'spirit_overreserved')
  assert(r.candidates[0]?.metrics.resource.unreserved >= 0, JSON.stringify(r.unevaluable).slice(0, 500))
  const seed = { skills: { main: 1, groups: [{ gems: [{ name: 'Fireball', level: 14 }] }] } }
  const x = await job('build_search_start', ref, {
    ...common,
    seeds: [seed],
    downgrades: [{ group: 1, gem: 1, to: 1, disclosed: true }],
  })
  assert.equal(x.repairs[0].issues[0].code, 'attribute_requirement_unmet')
  assert(x.stages.attribute_path)
  assert(x.candidates[0]?.candidate.downgrades[0].disclosed, JSON.stringify(x.repairs))
  const unknown = await job('build_search_start', await create(false), common)
  assert.equal(unknown.candidates.length, 0)
  assert(unknown.unevaluable.some((v: any) => v.context?.some((i: any) => i.context === 'progression')))
})
test('§27/28 keys, Pareto, unverified config cannot boost rankings', async () => {
  const ref = await ready()
  const state = (await call('build_stats', { build_id: ref.build_id })).data.state
  const key = (x: object) => evaluationKey({ ...state, ...x }, lock.commit)
  assert.notEqual(key({ main: 1 }), key({ main: 2 }))
  assert.notEqual(key({ gear: { a: { roll: 25 } } }), key({ gear: { a: { roll: 75 } } }))
  assert.notEqual(
    key({ conditions: [] }),
    key({ conditions: [{ key: 'conditionShocked', value: true }] }),
  )
  const buffed = (
    await call('build_set_config', {
      ...ref,
      conditions: [{ key: 'conditionMoving', value: true, source: 'unverified' }],
    })
  ).reference
  const candidates = [
    { tree: { action: 'add', nodes: [{ id: 4739 }] } },
    { config: { conditions: [{ key: 'conditionShocked', value: true, source: 'unverified' }] } },
  ]
  const x = await job('build_compare', buffed, { candidates })
  assert.equal(x.excluded_conditions[0].key, 'conditionMoving')
  assert.equal(x.candidates.length, 2)
  assert.equal(x.candidates[1].delta.CombinedDPS, 0)
  assert(x.cache_hits > 0)
  assert(x.incomparable_axes.includes('price'))
  assert(x.pareto_indices.includes(0))
})
test('RSS threshold recycles before the next request', async () => {
  const ref = await ready()
  const w = pool.interactive
  assert(w.rss > 0)
  const starts = w.starts
  w.rssLimit = w.rss
  await call('build_stats', { build_id: ref.build_id })
  assert.equal(w.starts, starts + 1)
  assert.equal(w.count, 1)
})
