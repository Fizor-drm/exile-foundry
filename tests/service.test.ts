import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { XMLParser } from 'fast-xml-parser'
import { Pool, lock } from '../packages/engine-adapter/pool.ts'
import { catalog, type Index } from '../packages/data-index/index.ts'
import { Service } from '../packages/build-service/service.ts'
import { market, defaults, type Reference, type Tool } from '../packages/build-service/contracts.ts'
import { decode, read, write } from '../packages/build-service/codec.ts'
import { apply, create } from '../packages/build-service/editor.ts'
import { validate } from '../packages/build-service/validation.ts'
const pool = new Pool()
const w = pool.interactive
let index: Index, svc: Service
const file = (path: string) => readFileSync(path, 'utf8')
const complex = file('tests/fixtures/complex.xml')
const params = { class: 'Sorceress', ascendancy: 'Stormweaver', level: 85 }
const progress = { act: 7, quests: [2, 3, 4, 11, 27, 29], ascendancy_points: 8 }
before(async () => {
  await w.start()
  index = await catalog('.local', lock.commit, () => w.request({ op: 'index' }, 60000))
  svc = new Service(index, w, market)
})
after(async () => pool.close())
async function call(tool: Tool, input: object, code?: string) {
  const r = await svc.call(tool, input)
  assert.equal(r.provenance.pob_version, lock.commit)
  assert.equal(r.provenance.price, null)
  assert.equal(r.provenance.price_source, null)
  assert.ok(Object.hasOwn(r.provenance, 'config_scenario') && r.provenance.gear_assumptions)
  if (code) {
    assert.equal(r.ok, false, tool + ' expected ' + code)
    if (!r.ok) assert.equal(r.error.code, code, JSON.stringify(r.error))
  } else if (!r.ok) assert.fail(tool + ' ' + JSON.stringify(r.error))
  return r as { reference: Reference; data: any; provenance: typeof r.provenance }
}
test('§8/24 — catalog provenance and explicit unavailable paths', async () => {
  assert.equal(index.nodes.size, 5422)
  assert.equal(index.db.nodes.filter((n) => n.attribute).length, 305)
  assert.equal(index.db.uniques.length, 443)
  assert.equal(index.db.uniques.filter((u) => !u.searchable).length, 8)
  assert.equal(index.db.gems.length, 1243)
  assert.equal(index.db.classes.length, 10)
  assert.equal(
    index.db.quests.reduce((s, q) => s + (q.points ?? 0), 0),
    24,
  )
  for (const kind of ['node', 'class', 'ascendancy', 'gem', 'unique', 'quest', 'slot', 'config']) {
    assert.ok((await call('build_search', { kind, query: '' })).data.total)
  }
  const u = (await call('build_unique_info', { name: 'Blackflame' })).data
  assert.deepEqual(u.variants, ['Pre 0.5.0', 'Current'])
  assert.equal(u.level, 20)
  assert.equal(u.price, null)
  assert.deepEqual((await call('build_market_capability', {})).data, market)
  await call('build_price_check', { item: 'Snakepit' }, 'market_unavailable')
  await call('build_create', { ...params, patch: '0.5' }, 'unsupported_patch')
  await call('build_create', { ...params, class: 'Unreleased' }, 'unknown_class')
  await call('build_import', { input: 'not a build' }, 'invalid_build')
  await call(
    'build_import',
    { input: complex.replace('treeVersion="1_0"', 'treeVersion="0_5"') },
    'unsupported_patch',
  )
})
test('§4/5/6 — lifecycle, roll, paths, cascade, explicit quest rewards and snapshots', async () => {
  let v = await call('build_create', { ...params, progression: progress })
  const { build_id } = v.reference
  assert.equal(v.data.audit.spirit.total, 100)
  assert.deepEqual(v.data.audit.points.normal, { used: 0, budget: 90 })
  assert.equal(v.data.audit.points.secondary, null)
  assert.equal(v.data.audit.points.weapon_sets.budget, 6)
  assert.equal(v.data.audit.points.ascendancy.budget, 8)
  v = await call('build_set_tree', {
    ...v.reference,
    action: 'add',
    nodes: [{ id: 18407, attribute: 'Dexterity' }, { id: 8867 }, { id: 56216, set: 1 }],
    auto_attribute: 'Intelligence',
  })
  assert.equal(v.data.method, 'in_place')
  assert.ok(v.data.tree.some((n: any) => n.id === 22419 && n.auto && n.attribute === 'Intelligence'))
  assert.equal(v.data.audit.points.ascendancy.used, 2)
  assert.deepEqual(v.data.audit.points.weapon_sets.used, [2, 0, 0])
  assert.deepEqual((await call('build_stats', { build_id })).data.metrics, v.data.metrics)
  await call(
    'build_set_tree',
    { ...v.reference, action: 'remove', nodes: [{ id: 22419 }] },
    'tree_disconnected',
  )
  v = await call('build_set_tree', {
    ...v.reference,
    action: 'remove',
    nodes: [{ id: 22419 }],
    cascade: true,
  })
  assert(!v.data.tree.some((n: any) => n.id === 18407))
  v = await call('build_set_skills', {
    ...v.reference,
    groups: [
      { gems: [{ name: 'Fireball', level: 3 }] },
      { gems: [{ name: 'Arctic Armour', level: 3 }] },
    ],
    main: 1,
  })
  assert.equal(v.data.audit.spirit.reserved, 30)
  const snap = await call('build_snapshot_create', { ...v.reference, name: 'before gear' })
  const gear = {
    'Ring 1': { kind: 'unique', name: 'Cracklecreep', roll: 80 },
    'Ring 2': { kind: 'manual', text: file('spikes/fixtures/item.txt') },
  }
  const before = v.data.metrics
  v = await call('build_set_gear', { ...v.reference, gear })
  assert.equal(v.provenance.gear_assumptions.slots['Ring 1'].roll, 80)
  assert.equal(v.provenance.gear_assumptions.slots['Ring 2'].source, 'user_provided')
  assert.equal(v.data.metrics.defence.fire - before.defence.fire, 28)
  assert(v.data.metrics.offence.hit_dps > before.offence.hit_dps)
  v = await call('build_set_config', {
    ...v.reference,
    scenario: 'boss_sustained',
    conditions: [{ key: 'enemyIsBoss', value: 'Pinnacle', source: 'user' }],
  })
  assert.equal(v.provenance.config_scenario, 'boss_sustained')
  assert.equal((await call('build_snapshot_list', { build_id })).data.length, 1)
  const restored = await call('build_snapshot_restore', {
    ...v.reference,
    snapshot_id: snap.data.snapshot_id,
  })
  assert.deepEqual(restored.data.metrics, before)
  assert.equal(restored.reference.revision, v.reference.revision + 1)
})
test('§5 — rejected edits are atomic; search records deficits, final enforces constraints', async () => {
  const initial = await call('build_create', {
    ...params,
    level: 10,
    progression: { act: 1, quests: [], ascendancy_points: 0 },
  })
  assert.equal(initial.data.audit.spirit.total, 1)
  const ref = initial.reference
  const key = { build_id: ref.build_id }
  const original = await call('build_stats', key)
  const skills = { groups: [{ gems: [{ name: 'Arctic Armour', level: 1 }] }], main: 1 }
  for (const [tool, edit, code] of [
    ['build_set_tree', { action: 'replace', nodes: [{ id: 18407 }] }, 'tree_disconnected'],
    ['build_set_tree', { action: 'add', nodes: [{ id: 999999 }] }, 'unknown_node_id'],
    ['build_set_tree', { action: 'add', nodes: [{ id: 8867 }] }, 'points_over_budget'],
    ['build_set_tree', { action: 'add', nodes: [{ id: 4739, set: 1 }] }, 'points_over_budget'],
    ['build_set_skills', skills, 'spirit_overreserved'],
    [
      'build_set_skills',
      { groups: [{ gems: [{ name: 'Fireball', level: 18 }] }], main: 1 },
      'gem_level_requirement_unmet',
    ],
    ['build_set_gear', { gear: { Helmet: { kind: 'unique', name: 'Cracklecreep' } } }, 'invalid_item'],
    [
      'build_set_gear',
      { gear: { 'Ring 1': { kind: 'unique', name: 'Snakepit' } } },
      'equipment_requirement_unmet',
    ],
  ] as const) {
    await call(tool, { ...ref, ...edit }, code)
    assert.deepEqual(await call('build_stats', key), original)
  }
  const b = create(
    { ...params, level: 10, progression: { act: 1, quests: [], ascendancy_points: 0 } },
    index,
  )
  apply(b, index, { skills })
  const r = await w.request({ op: 'load', xml: write(b, index) })
  assert.deepEqual(validate(b, r, index, 'search').issues[0], {
    code: 'spirit_overreserved',
    context: 'Spirit',
    missing: 29,
  })
  assert.throws(() => validate(b, r, index, 'final'))
  const low = await call('build_create', {
    class: 'Sorceress',
    level: 1,
    progression: { act: 1, quests: [], ascendancy_points: 0 },
  })
  await call(
    'build_set_tree',
    { ...low.reference, action: 'add', nodes: [{ id: 4739 }] },
    'points_over_budget',
  )
  const blank = await call('build_create', params)
  await call(
    'build_set_skills',
    { ...blank.reference, groups: [{ gems: [{ name: 'Fireball', level: 14 }] }], main: 1 },
    'attribute_requirement_unmet',
  )
})
test('passive jewel — synthetic Spark import, detach, reattach, export and desktop reload', async () => {
  const input = file('tests/fixtures/complex-jewel.xml')
  const a = await call('build_import', { input })
  const slot = 'Jewel 32671'
  const { build_id } = a.reference
  assert.equal(a.data.audit.points.normal.used, 110)
  assert.equal(a.provenance.gear_assumptions.slots[slot].source, 'user_provided')
  await call(
    'build_set_tree',
    { ...a.reference, action: 'remove', nodes: [{ id: 32671 }] },
    'invalid_slot',
  )
  await call(
    'build_import',
    {
      input: input
        .replace('Chimeric Vessel\nEmerald', 'Chimeric Vessel\nDiamond')
        .replace('Chimeric Vessel\r\nEmerald', 'Chimeric Vessel\r\nDiamond'),
    },
    'unsupported_mechanics',
  )
  const off = await call('build_set_gear', { ...a.reference, gear: { [slot]: { kind: 'empty' } } })
  assert(off.data.metrics.offence.combined_dps < a.data.metrics.offence.combined_dps)
  const on = await call('build_set_gear', {
    ...off.reference,
    gear: {
      [slot]: {
        kind: 'manual',
        text: 'Rarity: RARE\nChimeric Vessel\nEmerald\n10% increased Lightning Damage\n15% increased Elemental Ailment Threshold',
      },
    },
  })
  assert.deepEqual(on.data.metrics, a.data.metrics)
  const parser = new XMLParser({ ignoreAttributes: false })
  const actual = parser.parse(
    decode((await call('build_export', { build_id, format: 'code' })).data.code),
  ).PathOfBuilding2
  const desktop = parser.parse(file('tests/fixtures/desktop-jewel.xml')).PathOfBuilding2
  assert.deepEqual(actual.Tree.Spec.Sockets.Socket, { '@_nodeId': '32671', '@_itemId': '11' })
  assert.deepEqual(actual.Tree.Spec, desktop.Tree.Spec)
  assert.deepEqual(actual.Items.Item, desktop.Items.Item)
  assert.match(
    actual.Items.Item.find((i: any) => i['@_id'] === '11')['#text'],
    /10% increased Lightning Damage/,
  )
  compareStats(actual, desktop)
  assert(
    (await call('build_export', { build_id, format: 'build' })).data.omitted_features.includes(
      'passive_jewels',
    ),
  )
})
function compareStats(actual: any, desktop: any) {
  for (const key of [
    'Life',
    'TotalEHP',
    'TotalDPS',
    'CombinedDPS',
    'Spirit',
    'SpiritUnreserved',
    'FireResist',
    'ColdResist',
    'LightningResist',
    'ChaosResist',
    'Int',
    'EnergyShield',
  ]) {
    const stat = (x: any) =>
      Number(x.Build.PlayerStat.find((e: any) => e['@_stat'] === key)?.['@_value'])
    const expected = stat(desktop)
    assert(Math.abs(stat(actual) - expected) <= Math.abs(expected) * 0.01, key)
  }
}
test('§7/23 — desktop import code, structure and stat parity', async () => {
  const xml = new XMLParser({ ignoreAttributes: false })
  const desktop = xml.parse(file('tests/fixtures/desktop.xml')).PathOfBuilding2
  const a = await call('build_import', { input: complex })
  const { build_id } = a.reference
  const { code, xml: raw } = (await call('build_export', { build_id, format: 'code' })).data
  assert.equal(decode(code), raw)
  const actual = xml.parse(raw).PathOfBuilding2
  assert.deepEqual(actual.Tree.Spec, desktop.Tree.Spec)
  assert.deepEqual(actual.Skills.SkillSet, desktop.Skills.SkillSet)
  assert.deepEqual(actual.Items.Item, desktop.Items.Item)
  assert.deepEqual(actual.Items.ItemSet.Slot, desktop.Items.ItemSet.Slot)
  compareStats(actual, desktop)
  const round = await call('build_import', { input: code })
  assert.deepEqual(round.data.metrics, a.data.metrics)
  const audit = (await call('build_audit', { build_id })).data
  assert.equal(audit.points.normal.used, 109)
  assert.equal(audit.spirit.reserved, 151)
  const guide = (await call('build_export', { build_id, format: 'build' })).data
  assert(
    guide.xml && guide.guide.skills.length && guide.omitted_features.includes('rare_item_modifiers'),
  )
  assert(guide.omitted_features.includes('unique_rolls_and_variants'))
  const small = await call('build_import', { input: file('spikes/fixtures/known.xml') })
  assert.equal(small.data.metrics.defence.life, 1124)
  const reserved = await call('build_import', { input: file('spikes/results/fire.xml') })
  assert.equal(reserved.data.audit.spirit.reserved, 130)
  assert.equal(reserved.data.metrics.offence.combined_dps, 107.58819658318)
})
test('§29 — unlocked set 3 excluded from guide only', async () => {
  const a = await call('build_create', { class: 'Duelist', ascendancy: 'Master at Arms', level: 90 })
  const tree = { action: 'add', nodes: [{ id: 59779, set: 3 }] }
  await call('build_set_tree', { ...a.reference, ...tree }, 'weapon_set_locked')
  const unlocked = await call('build_set_tree', {
    ...a.reference,
    action: 'add',
    nodes: [{ id: 50042 }, ...tree.nodes],
  })
  const x = (await call('build_export', { build_id: a.reference.build_id, format: 'build' })).data
  assert.match(x.xml, /WeaponSet3/)
  assert.deepEqual(x.excluded_node_ids, [59779])
  assert(x.compatibility_warnings.includes('incomplete_tree'))
  assert(x.compatibility_warnings.includes('game_acceptance_unverified'))
  assert(!x.guide.passives.some((n: any) => n.weapon_set === 3))
  await call('build_set_tree', { ...unlocked.reference, action: 'add', nodes: [], weapon_set: 3 })
  const stopped = (await call('build_export', { build_id: a.reference.build_id, format: 'build' })).data
  assert.equal(stopped.guide, null)
  assert(stopped.compatibility_warnings.includes('guide_suppressed'))
  assert.match(stopped.xml, /WeaponSet3/)
})
test('§30/36 — cold search, recycle, crash, timeout and stale/racing candidates', async () => {
  assert(!pool.search.child)
  const a = await call('build_import', { input: complex })
  const key = { build_id: a.reference.build_id }
  const original = await call('build_stats', key)
  const starts = w.starts
  w.limit = w.count
  assert.deepEqual(await call('build_stats', key), original)
  assert.equal(w.starts, starts + 1)
  w.limit = defaults.worker_limit
  const crash = svc.call('build_stats', key)
  await new Promise((r) => setTimeout(r, 10))
  w.child!.kill()
  const error = await crash
  assert(!error.ok && error.error.code === 'engine_crashed')
  assert.deepEqual(await call('build_stats', key), original)
  await assert.rejects(w.request({ op: 'load', xml: complex }, 1), /engine_timeout/)
  assert.deepEqual(await call('build_stats', key), original)
  const [one, two] = await Promise.all(
    [1, 2].map((value) =>
      svc.call('build_apply_candidate', {
        ...a.reference,
        candidate: { config: { conditions: [{ key: 'conditionStationary', value, source: 'user' }] } },
      }),
    ),
  )
  assert(one.ok && !two.ok && two.error.code === 'revision_conflict')
  await call(
    'build_apply_candidate',
    { ...a.reference, candidate: { gear: { Helmet: { kind: 'empty' } } } },
    'revision_conflict',
  )
  assert.equal((await call('build_stats', key)).reference.revision, 2)
  const search = await pool.search.request({ op: 'load', xml: complex })
  assert.equal(search.stats.TotalDPS, original.data.metrics.offence.hit_dps)
  await pool.search.stop()
  assert(!pool.search.child)
})

test('explicit variant and main group, locked active set, configuration and final thresholds', async () => {
  const a = await call('build_create', {
    ...params,
    progression: progress,
    gear: {
      'Ring 1': { kind: 'unique', name: 'Blackflame', variant: 'Current', roll: 40 },
      Helmet: { kind: 'template', base: 'Twig Circlet', mods: ['+30 to Intelligence'] },
    },
  })
  assert.equal(a.provenance.gear_assumptions.slots['Ring 1'].variant, 'Current')
  await call(
    'build_set_tree',
    { ...a.reference, action: 'add', nodes: [], weapon_set: 3 },
    'weapon_set_locked',
  )
  const skills = await call('build_set_skills', {
    ...a.reference,
    groups: [{ gems: [{ name: 'Ice Nova', level: 3 }] }, { gems: [{ name: 'Fireball', level: 3 }] }],
    main: 2,
  })
  const key = { build_id: a.reference.build_id }
  const saved = await call('build_export', { ...key, format: 'xml' })
  assert.match(saved.data.xml, /mainSocketGroup="2"/)
  assert.match(saved.data.xml, /variant="2"/)
  const c = await call('build_set_config', {
    ...skills.reference,
    scenario: 'mapping',
    conditions: [{ key: 'conditionMoving', value: true, source: 'unverified' }],
  })
  assert(c.data.audit.warnings.includes('unverified_config'))
  const b = read(
    {
      input: complex,
      progression: {
        act: 7,
        quests: index.db.quests.filter((q) => !q.options).map((q) => q.id),
        ascendancy_points: 8,
      },
    },
    index,
  )
  const r = await w.request({ op: 'load', xml: write(b, index) })
  assert.throws(() => validate(b, r, index, 'final', { min_dps: 1e10 }), /CombinedDPS/)
  assert.throws(() => validate(b, r, index, 'final', { max_price: 10 }), /price/)
})
