import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { Pool, lock } from '../packages/engine-adapter/pool.ts'
import { catalog, type Index } from '../packages/data-index/index.ts'
import { Service } from '../packages/build-service/service.ts'
import { market, type Reference, type Tool } from '../packages/build-service/contracts.ts'
import { controls, distance, concept, inactive } from '../packages/build-service/profiles.ts'
import { create as newState, apply } from '../packages/build-service/editor.ts'
import { write } from '../packages/build-service/codec.ts'
import { readFileSync } from 'node:fs'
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
const mapping = { profile: 'one_button', constraints: { min_resist: 0 }, rounds: 1 }
const skill = (name: string, level = 1) => ({ gems: [{ name, level }] })
const tree = (id: number) => ({ tree: { action: 'add', nodes: [{ id }] } })

const generate = (ref: Reference, args: object) =>
  job('build_generate_start', ref, { ...mapping, ...args })
test('mechanics: pinned reverse lookup and four stages for Eviscerate', async () => {
  const q = { mechanic: 'frenzy_charge' }
  const hits = (await call('build_search_mechanics', { ...q, role: 'consumer', sources: ['skill'] }))
    .data
  assert.equal(hits.commit, lock.commit)
  const item = hits.items.find((v: any) => v.name === 'Eviscerate')
  assert(item)
  const chain = (await call('build_find_synergies', { ...q, source: 'skill', id: item.id })).data
    .chains[0]
  assert.deepEqual(
    chain.stages.map((s: any) => s.role),
    ['generator', 'consumer', 'trigger', 'frequency'],
  )
  assert(chain.stages.every((s: any) => s.total > 0))
  assert(chain.stages.some((s: any) => s.items.some((v: any) => v.unsupported_mechanics.length)))
})
test('§19/20/35 concurrent generation, distinct concepts, immutable revision until apply', async () => {
  const ref = await ready()
  const read = { build_id: ref.build_id }
  const original = await call('build_stats', read)
  const seeds = [
    { candidate: tree(4739) },
    { candidate: tree(18845) },
    { candidate: { skills: { main: 1, groups: [skill('Ice Nova')] } } },
  ]
  const { job_id } = (
    await call('build_generate_start', {
      ...ref,
      ...mapping,
      reproducible: true,
      seeds,
      diversity: { target_concepts: 2, max_per_concept: 1, min_concept_distance: 0.1 },
    })
  ).data
  await call('build_generate_start', { ...ref, ...mapping }, 'job_already_running')
  assert.deepEqual(await call('build_stats', read), original)
  assert.equal((await call('job_status', { job_id })).data.status, 'running')
  const result = await finish(job_id)
  assert.equal(result.concepts, 2, JSON.stringify(result.unevaluable).slice(0, 900))
  assert.equal(new Set(result.candidates.map((r: any) => r.details.features.skill)).size, 2)
  assert.deepEqual(await call('build_stats', read), original)
  const row = result.candidates[0]
  const applied = await call('build_apply_candidate', { ...ref, candidate: row.candidate })
  assert.equal(applied.reference.revision, ref.revision + 1)
  assert.equal(applied.data.metrics.offence.combined_dps, row.metrics.offence.combined_dps)
})
test('§17 mapping, boss buttons, resource sustain, rejection and bounded rounds', async () => {
  const ref = await ready()
  const seed = { candidate: { skills: { main: 1, groups: [skill('Fireball'), skill('Ice Nova')] } } }
  const r = await generate(ref, { seeds: [seed, {}] })
  assert.equal(r.candidates.length, 1)
  const op = r.candidates[0].details.controls
  assert.equal(op.mapping.main, 1)
  assert.equal(op.operation_count, 1)
  assert.equal(op.holdable, 'unknown')
  assert.equal(op.resource_sustain, 'sustained')
  assert(r.unevaluable.some((v: any) => v.reason === 'operation_limit'))
  const b = await generate(ref, {
    seeds: [seed],
    constraints: { min_resist: 0, boss_only_groups: [2], boss_buttons: 2 },
  })
  assert.equal(b.candidates[0].details.controls.boss.operation_count, 2)
  const high = await generate(ref, {
    seeds: [
      {
        candidate: {
          skills: { main: 1, groups: [skill('Fireball', 14)] },
          gear: { Helmet: { kind: 'template', base: 'Twig Circlet', mods: ['+120 to Intelligence'] } },
        },
      },
    ],
  })
  assert.equal(high.candidates.length, 0)
  assert(
    high.unevaluable.some((v: any) => v.reason === 'resource_insufficient'),
    JSON.stringify(high.unevaluable).slice(0, 450),
  )
  const limited = await generate(ref, { rounds: 3, evaluations: 3 })
  assert.equal(limited.reason, 'evaluation_budget')
  assert.equal(limited.evaluations, 3)
  assert.equal(r.reason, 'round_budget')
  assert.equal(
    (await generate(ref, { constraints: { min_resist: 0, required_uniques: ['Andvarius'] } })).candidates
      .length,
    0,
  )
})
test('§18/34 eccentric thresholds, seeded lottery, evidence and zero contribution', async () => {
  const ref = await ready()
  const args = {
    profile: 'eccentric',
    constraints: { min_resist: -25, min_dps: 5, min_ehp: 500 },
    random: {
      seed: 12,
      uniques: [{ slot: 'Ring 1', name: 'Andvarius' }],
      attributes: [
        { id: 22419, attribute: 'Intelligence' },
        { id: 22419, attribute: 'Strength' },
      ],
    },
  }
  const r = await generate(ref, args)
  const row = r.candidates[0]
  assert(row, JSON.stringify(r.unevaluable).slice(0, 800))
  assert(row.metrics.offence.combined_dps >= 5 && row.metrics.defence.ehp >= 500)
  assert.equal(row.metrics.eccentricity.rarity, null)
  assert.equal(row.metrics.eccentricity.novelty, 0)
  assert.equal(row.metrics.eccentricity.novelty_features.uniques, 'unknown')
  assert.equal(row.metrics.eccentricity.mechanical_dependency, 0)
  assert.deepEqual(row.details.evidence.non_contributing, ['Ring 1'])
  assert.deepEqual((await generate(ref, args)).candidates, r.candidates)
  assert.equal(
    (await generate(ref, { ...args, constraints: { ...args.constraints, min_dps: 999999 } })).candidates
      .length,
    0,
  )
  assert.equal(
    (await generate(ref, { ...args, constraints: { ...args.constraints, min_ehp: 999999 } })).candidates
      .length,
    0,
  )
  assert.equal((await generate(ref, { ...args, constraints: { min_resist: 75 } })).candidates.length, 0)
})
test('§34 paired PoB observations, confounders and condition isolation', async () => {
  const ref = await ready()
  const hypothesis = {
    hypothesis_id: 'spell',
    interaction: 'Added spell damage',
    required_conditions: ['cast'],
    comparisons: [
      { label: 'damage', kind: 'skill', without: { tree: { action: 'remove', nodes: [{ id: 4739 }] } } },
      {
        label: 'charge',
        kind: 'charge',
        with: {
          config: { conditions: [{ key: 'useFrenzyCharges', value: true, source: 'unverified' }] },
        },
        without: {
          config: { conditions: [{ key: 'useFrenzyCharges', value: false, source: 'unverified' }] },
        },
      },
      {
        label: 'attributes',
        kind: 'skill',
        without: { skills: { main: 1, groups: [skill('Fireball', 14)] } },
      },
    ],
  }
  const r = await job('build_test_hypothesis', ref, { hypothesis, candidate: tree(4739) })
  const partial = await job('build_test_hypothesis', ref, {
    hypothesis,
    candidate: tree(4739),
    evaluations: 1,
  })
  assert.equal(partial.evidence.status, 'inconclusive')
  assert.equal(partial.reason, 'evaluation_budget')
  assert.equal(r.evidence.status, 'conditional')
  const [positive, charge, confounded] = r.evidence.comparisons
  assert(positive.delta > 0 && positive.contributes)
  assert.notDeepEqual(charge.with.conditions, charge.without.conditions)
  assert.equal(confounded.without.metrics, null)
  assert.equal(confounded.delta, null)
  assert.equal(confounded.without.issues[0].code, 'attribute_requirement_unmet')
  assert.equal((await call('build_stats', { build_id: ref.build_id })).data.state.conditions.length, 1)
})
test('seedless construction and caller-directed continuation share total budgets', async () => {
  const ref = await create()
  const first = await generate(ref, { evaluations: 12 })
  assert(first.candidates.length, JSON.stringify(first.unevaluable).slice(0, 600))
  const next = await generate(ref, { continue_from: first.job_id, seeds: [{ candidate: { skills } }] })
  assert.equal(next.prior_rounds, 1)
  assert.equal(next.budget, 12)
  assert(next.evaluations > first.evaluations && next.evaluations <= 12)
  await call(
    'build_generate_start',
    { ...ref, ...mapping, reproducible: true, continue_from: first.job_id },
    'constraints_unsatisfiable',
  )
})
test('Oro, Frenzy routes and weapon comparisons are expressible, missing items remain unknown', async () => {
  const ref = await ready()
  const hypothesis = JSON.parse(readFileSync('tests/fixtures/infernal-comparisons.json', 'utf8'))
  const r = await job('build_test_hypothesis', ref, { hypothesis })
  assert.equal(r.evidence.comparisons.length, hypothesis.comparisons.length)
  assert.equal(r.evidence.comparisons[0].errors[0].code, 'unknown_unique')
  assert.equal(r.evidence.comparisons[0].contributes, null)
})
test('operation exclusions, movement opt-in, combo, missing axes and inactive gear', async () => {
  const b = newState({ class: 'Sorceress', level: 85 }, index)
  apply(b, index, { skills, gear: { 'Ring 1': { kind: 'unique', name: 'Andvarius' } } })
  const result = await pool.interactive.request({ op: 'load', xml: write(b, index) })
  assert.deepEqual(inactive(b, result), [])
  const disabled = structuredClone(result)
  disabled.gear['Ring 1'].active = false
  assert.deepEqual(inactive(b, disabled), ['Ring 1'])
  const before = concept(b, index, result)
  assert.equal(distance(before, { ...before, operations: 'unknown', defence: 'unknown' }), 0)
  const travel = index.db.gems.find(
    (g) =>
      !g.reservation &&
      !g.support &&
      !g.meta &&
      g.tags.includes('Travel') &&
      !g.tags.includes('Triggered'),
  )!
  const meta = index.db.gems.find((g) => g.meta)!
  // Structural accounting uses the pinned tags only. Do not infer performance from this edited list.
  b.groups.push(skill(travel.id), skill('Arctic Armour'), {
    gems: [
      { name: meta.id, level: 1 },
      { name: 'Ice Nova', level: 1 },
    ],
  })
  const basic = controls(b, result, index)
  assert.equal(basic.operation_count, 1)
  assert.equal(basic.mapping.movement, 1)
  assert(basic.ignored.includes('Arctic Armour') && basic.ignored.includes('Ice Nova'))
  assert.equal(controls(b, result, index, { count_movement: true, combo_actions: 2 }).operation_count, 4)
  b.groups.push(skill('Eviscerate'))
  assert.equal(controls(b, result, index).resource_sustain, 'unknown')
})
