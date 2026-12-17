import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { Pool, lock } from '../packages/engine-adapter/pool.ts'
import { catalog, type Index } from '../packages/data-index/index.ts'
import { Service } from '../packages/build-service/service.ts'
import { market, type Reference, type Tool } from '../packages/build-service/contracts.ts'
import { create as newState } from '../packages/build-service/editor.ts'
import { Failure } from '../packages/build-service/contracts.ts'
import { readFileSync } from 'node:fs'
import { PriceBook, pricePolicy } from '../packages/build-service/market.ts'
import { cost } from '../packages/build-service/optimization.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ManualStore } from '../packages/data-index/manual.ts'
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
const price = { item: 'Andvarius', amount: 10, currency: 'ex', source: 'user_provided', samples: 3 }
test('13 price provenance, persistence, expiry, missing and sparse quotes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'book-'))
  try {
    const path = join(dir, 'book.json')
    const book = new PriceBook(path)
    const now = Date.now()
    book.register({ ...price, registered_at: new Date(now).toISOString() })
    const restored = new PriceBook(path)
    assert.equal(restored.snapshot(now + pricePolicy.maxAgeMs).quote(price)?.price, 10)
    assert.equal(restored.snapshot(now + pricePolicy.maxAgeMs + 1).quote(price)?.price, null)
    assert.equal(restored.snapshot().quote({ ...price, kind: 'template' }), null)
    await call('build_price_check', { item: price.item }, 'market_unavailable')
    for (const patch of [
      { samples: undefined },
      { source: ' ' },
      { samples: 0 },
      { amount: -1 },
      { registered_at: new Date(now + 86400000).toISOString() },
    ])
      await call('build_price_register', { ...price, ...patch }, 'invalid_input')
    for (const [patch, warn] of [
      [{ samples: 2 }, 'price_sample_insufficient'],
      [{ registered_at: new Date(now - 8 * 86400000).toISOString() }, 'stale_price'],
    ] as const) {
      await call('build_price_register', { ...price, ...patch })
      const q = (await call('build_price_check', { item: price.item })).data
      assert.equal(q.price, null)
      assert.deepEqual(q.warnings, [warn])
    }
    await call('build_price_register', price)
    const r = await svc.call('build_price_check', { item: price.item })
    assert(r.ok)
    assert.equal(r.provenance.price, 10)
    assert.equal(r.provenance.price_source, price.source)
    assert.equal((r.data as any).samples, 3)
    assert(r.provenance.prices_as_of)
  } finally {
    rmSync(dir, { recursive: true })
  }
})
test('15 explicit request once, 429 Retry-After, historical volume conversion by league', async () => {
  const book = new PriceBook()
  let requests = 0
  const hour = Math.floor(Date.now() / 3600000) * 3600
  await assert.rejects(
    book.advance(async () => {
      requests++
      return { status: 429, headers: { get: () => '32' }, json: async () => null }
    }),
    (err: unknown) => {
      assert(err instanceof Failure)
      assert.equal(err.fault.code, 'market_rate_limited')
      assert.equal(err.fault.retry_after, 32)
      return true
    },
  )
  assert.equal(requests, 1)
  const from = 'Metadata/Items/Currency/A',
    to = 'Metadata/Items/Currency/B'
  book.register({ ...price, currency: from })
  const q = { item: price.item, currency: to, league: 'Standard' }
  const old = book.snapshot()
  await book.advance(async (url) => {
    assert.equal(url, 'https://web.poecdn.com/api/currency-exchange/poe2')
    return {
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        next_change_id: hour,
        markets: [{ league: q.league, market_pair: [from, to], volume_traded: { [from]: 20, [to]: 5 } }],
      }),
    }
  })
  assert.equal(old.quote(q)?.price, null)
  assert.equal(book.snapshot().quote({ ...q, league: 'Other' })?.price, null)
  const quote = book.snapshot().quote(q)!
  assert.equal(quote.price, 2.5)
  assert.equal(quote.conversion?.end, new Date(hour * 1000).toISOString())
})
test('32 exact decimal cap and missing live inventory identity', () => {
  const book = new PriceBook()
  const state = newState({ class: 'Sorceress', level: 85 }, index)
  for (const [item, amount] of [
    ['a', 0.1],
    ['b', 0.2],
  ] as const) {
    book.register({ ...price, item, amount, kind: 'template' })
    state.gear[item] = { raw: 'rare', source: 'market_estimate', template_id: item, roll: null }
  }
  const prices = book.snapshot()
  assert.equal(cost(state, prices, money(0.3)).budget_verified, true)
  assert.equal(cost(state, prices, money(0.29999999999999993)).status, 'over_budget')
  state.gear.a.source = 'live_listing'
  assert.equal(cost(state, prices, money(1)).status, 'price_unknown')
  state.gear.a.inventory_id = 'listing'
  assert.equal(cost(state, prices, money(1)).slots[0].source, 'live_listing')
})
const money = (amount: number) => ({ amount, currency: 'ex' })
const head = (template_id: string, ...mods: string[]) => ({
  kind: 'template',
  base: 'Twig Circlet',
  template_id,
  mods: ['+75% to all Elemental Resistances', ...mods],
})
const cheap = head('basic', '+20 to maximum Life')
const attack = head('attack', '80% increased Spell Damage')
const defence = head('defence', '+200 to maximum Life')
const ring = {
  kind: 'manual',
  template_id: 'loop',
  text: readFileSync('spikes/fixtures/item.txt', 'utf8'),
  inventory_id: 'stock',
}
async function setup() {
  for (const [item, amount] of Object.entries({ basic: 7, attack: 60, defence: 40, loop: 3, other: 4 }))
    await call('build_price_register', { ...price, item, amount, kind: 'template' })
  return ready()
}
test('14 greedy gear repair, all slot pricing, hard floors and final PoB verification', async () => {
  const ref = await setup()
  const gear_options = { Helmet: [cheap, attack, defence], 'Ring 1': [ring] }
  const result = await job('build_optimize_gear', ref, {
    equipment_budget: money(10),
    gear_options,
    constraints: { min_ehp: 1050 },
  })
  const row = result.candidates[0]
  assert(row, JSON.stringify(result.unevaluable))
  assert.equal(result.optimality, 'best_of_evaluated')
  assert(result.visits >= result.evaluations && result.evaluations <= 100)
  assert.equal(result.limit_basis.min_ehp, 'specified')
  assert.equal(result.limits.min_dps, result.baseline.offence.combined_dps)
  assert(row.metrics.defence.ehp >= 1050 && row.metrics.defence.fire >= 75)
  assert(row.details.verified && row.metrics.price <= 10)
  assert(result.unevaluable.some((v: any) => v.code === 'over_budget'))
  const both = await job('build_optimize_gear', ref, {
    equipment_budget: money(10),
    gear_options: {
      Helmet: [{ ...cheap, mods: ['+45% to all Elemental Resistances'] }],
      'Ring 1': [
        {
          ...ring,
          text: ring.text.replace('+30% to Cold Resistance', '+30% to all Elemental Resistances'),
        },
      ],
    },
  })
  const relaxed = await job('build_optimize_gear', ref, {
    equipment_budget: money(3),
    gear_options: { 'Ring 1': [ring] },
    constraints: { min_resist: 0 },
  })
  assert.equal(relaxed.candidates[0].metrics.price, 3)
  const fixed = (await call('build_set_gear', { ...ref, gear: { 'Ring 1': ring } })).reference
  const pair = await job('build_optimize_gear', fixed, {
    equipment_budget: money(10),
    gear_options: { Helmet: [cheap, attack] },
  })
  const chosen = pair.candidates[0]
  assert.equal(chosen.metrics.price, 10)
  assert.deepEqual(chosen.details.pricing.slots.map((s: any) => s.source).sort(), [
    'template',
    'user_provided',
  ])
  assert.equal(chosen.details.pricing.slots[0].quote.samples, 3)
  assert.equal(both.candidates[0].metrics.price, 10)
  assert.equal(both.candidates[0].metrics.defence.lightning, 75)
  const cutoff = await job('build_optimize_gear', await ready(), {
    equipment_budget: money(10),
    evaluations: 3,
    gear_options,
  })
  assert.equal(cutoff.reason, 'evaluation_budget')
  assert.equal(cutoff.evaluations, 3)
  assert.equal(cutoff.candidates[0].metrics.price, 7)
  console.log(
    'optimized',
    pair.evaluations,
    pair.visits,
    chosen.metrics.offence.combined_dps,
    chosen.metrics.defence.ehp,
  )
})
const strongest = {
  profile: 'strongest',
  subprofile: 'balanced',
  rounds: 1,
  equipment_budget: money(10),
}
test('16 mandatory bands, scenario and Pareto priorities for five strongest subprofiles', async () => {
  const ref = await setup()
  for (const field of ['subprofile', 'equipment_budget'])
    await call('build_generate_start', { ...strongest, ...ref, [field]: undefined }, 'invalid_input')
  const seeds = [cheap, attack, defence].map((Helmet) => ({ candidate: { gear: { Helmet } } }))
  for (const [subprofile, equipment_budget, expected] of [
    ['balanced', money(10), 'basic'],
    ['balanced', money(100), 'attack'],
    ['mapper', money(100), 'attack'],
    ['bosser', money(100), 'attack'],
    ['survivability', { unlimited: true, currency: 'ex' }, 'defence'],
    ['budget_efficiency', money(100), 'basic'],
  ] as const) {
    const r = await job('build_generate_start', ref, {
      ...strongest,
      subprofile,
      equipment_budget,
      seeds,
    })
    const row = r.candidates[0]
    assert(row, JSON.stringify(r.unevaluable))
    console.log(
      subprofile,
      equipment_budget,
      row.candidate.gear.Helmet.template_id,
      row.metrics.price,
      row.metrics.offence.combined_dps,
      row.metrics.defence.ehp,
      r.evaluations,
    )
    assert.equal(row.candidate.gear.Helmet.template_id, expected)
    assert.equal(row.details.recommendation.subprofile, subprofile)
    assert.equal(
      r.scenario,
      subprofile === 'bosser' ? 'boss_sustained' : subprofile === 'mapper' ? 'mapping' : 'baseline',
    )
    assert(r.budget_verified && row.details.pricing.budget_verified)
  }
})
test('32 duplicate price or inventory, unknown prices and immutable continuation quotes', async () => {
  const ref = await setup()
  const run = (gear: object, extra = {}) =>
    job('build_generate_start', ref, {
      ...strongest,
      constraints: { min_resist: 0 },
      seeds: [{ candidate: { gear } }],
      ...extra,
    })
  for (const second of [
    { ...ring, inventory_id: 'different' },
    { ...ring, template_id: 'other' },
  ]) {
    const r = await run({ 'Ring 1': ring, 'Ring 2': second })
    assert(!r.candidates.length && !r.unverified.length)
    assert.equal(r.unevaluable[0].code, 'duplicate_item')
  }
  const unknown = await run({ Helmet: head('unpriced') })
  assert.equal(unknown.candidates.length, 0)
  assert.equal(unknown.unverified[0].metrics.price, null)
  assert.equal(unknown.budget_verified, false)
  const first = await run({ Helmet: cheap })
  await call('build_price_register', { ...price, kind: 'template', item: 'basic', amount: 100 })
  const continued = await run({ Helmet: cheap }, { continue_from: first.job_id })
  assert.equal(continued.candidates[0].metrics.price, 7)
  assert.equal((await run({ Helmet: cheap })).candidates.length, 0)
})
test('manual replacement history, partial opt-in and stale candidate protection', async () => {
  const ref = await setup()
  const text = readFileSync('tests/fixtures/greentusk.txt', 'utf8')
  const name = 'Greentusk'
  await call('build_define_unique', { text })
  const changed = text.replace('+15 to Dexterity', '+16 to Dexterity')
  await call('build_define_unique', { text: changed }, 'definition_conflict')
  await call('build_price_register', { ...price, item: name, amount: 2 })
  const seeds = [
    {
      candidate: {
        gear: {
          'Weapon 1': { kind: 'unique', name },
          Helmet: head('basic', '+60 to Strength', '+60 to Dexterity'),
        },
      },
    },
  ]
  const args = { ...strongest, seeds, constraints: { min_dps: 0, min_ehp: 0 } }
  const no = await job('build_generate_start', ref, args)
  assert(!no.candidates.length)
  assert(
    no.unevaluable.some((v: any) => v.code === 'unsupported_mechanics'),
    JSON.stringify(no.unevaluable),
  )
  const yes = await job('build_generate_start', ref, { ...args, allow_partial: true })
  const row = yes.candidates[0]
  assert(row, JSON.stringify(yes.unevaluable))
  assert.equal(row.details.calculation_scope, 'parsed_mods_only')
  assert(row.unsupported_mechanics.length)
  await call('build_replace_unique', { name, text: changed })
  const history = (await call('build_unique_history', { name })).data
  assert.equal(history[0].before.text, text)
  assert.equal(history[0].after.text, changed)
  assert(history[0].changed_at)
  await call('build_apply_candidate', { ...ref, candidate: row.candidate }, 'definition_conflict')
  const dir = mkdtempSync(join(tmpdir(), 'manual-history-'))
  try {
    const path = join(dir, 'store.json'),
      store = new ManualStore()
    store.load(path, index)
    store.define({ text }, index)
    store.define({ text: changed }, index, true, name)
    const restored = new ManualStore()
    restored.load(path, index)
    assert.equal(restored.history(name)[0].before.text, text)
    assert(restored.find(name)?.raw.includes('+16 to Dexterity'))
  } finally {
    rmSync(dir, { recursive: true })
  }
})
