import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { XMLParser } from 'fast-xml-parser'
import { Pool, lock } from '../packages/engine-adapter/pool.ts'
import { catalog, Index } from '../packages/data-index/index.ts'
import { market, type Tool, type Reference } from '../packages/build-service/contracts.ts'
import { Service } from '../packages/build-service/service.ts'
import { decode } from '../packages/build-service/codec.ts'
const pool = new Pool()
const read = (name: string) => readFileSync('tests/fixtures/' + name, 'utf8')
const record = JSON.parse(readFileSync('docs/phase1c5-evidence.json', 'utf8'))
const parser = new XMLParser({ ignoreAttributes: false })
const dir = mkdtempSync(join(tmpdir(), 'manual-uniques-')),
  path = join(dir, 'definitions.json')
let svc: Service, index: Index
async function call(tool: Tool, input: object, code?: string) {
  const r = await svc.call(tool, input)
  assert.equal(r.provenance.price, null)
  if (code) {
    assert(!r.ok)
    assert.equal(r.error.code, code)
  } else if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r as { reference: Reference; data: any; provenance: typeof r.provenance }
}
before(async () => {
  index = await catalog('.local', lock.commit, () => pool.interactive.request({ op: 'index' }, 60000))
  index.manual.load(path, index)
  svc = new Service(index, pool.interactive, market, pool.search)
  for (const [i, k] of ['oro', 'greentusk'].entries()) {
    const r = await call('build_define_unique', {
      text: read(k + '.txt'),
      roll_policy: i ? 'fixed' : 'median',
    })
    assert.equal(r.data.source, 'user_provided')
    assert.equal(r.data.price, null)
  }
  const next = new Index(index.db)
  next.manual.load(path, next)
  svc = new Service(next, pool.interactive, market, pool.search)
})
after(async () => {
  svc?.shutdown()
  await pool.close()
  unlinkSync(path)
  rmdirSync(dir)
})
test('persistent user definitions, conflict policy, unknown grants and explicit override', async () => {
  const oro = read('oro.txt')
  await call(
    'build_define_unique',
    { text: oro.replace('Infernal Step', 'Missing Skill') },
    'unknown_gem',
  )
  await call('build_define_unique', { text: oro.replace('251', '255') }, 'definition_conflict')
  const text = oro.replace("Oro's Sacrifice", 'Blackheart')
  const r = await call('build_define_unique', { text })
  assert.equal(r.data.default_origin, 'bundled')
  assert.equal((await call('build_unique_info', { name: 'Blackheart' })).data.origin, 'bundled')
  assert.equal(
    (await call('build_unique_info', { name: 'Blackheart', origin: 'manual' })).data.base,
    'Twilight Longsword',
  )
  const { reference } = await call('build_create', record.params)
  const gear = { 'Weapon 1': { kind: 'unique', name: 'Blackheart', origin: 'manual' } }
  const equipped = await call('build_set_gear', { ...reference, gear })
  assert.equal(equipped.provenance.gear_assumptions.slots['Weapon 1'].source, 'user_provided')
  await call(
    'build_set_gear',
    { ...equipped.reference, gear: { 'Weapon 1': { ...gear['Weapon 1'], roll: 10 } } },
    'invalid_item',
  )
  const direct = await call('build_set_gear', {
    ...equipped.reference,
    gear: { 'Weapon 1': { kind: 'manual', text: read('greentusk.txt') } },
  })
  assert.equal(direct.data.audit.unsupported_mechanics.length, 4)
})
for (const key of ['oro', 'greentusk'])
  test(key + ' — item text, provenance, partial calculation, export and desktop parity', async () => {
    const oro = key === 'oro'
    const name = oro ? "Oro's Sacrifice" : 'Greentusk'
    const info = (await call('build_unique_info', { name })).data
    assert.equal(info.origin, 'manual')
    assert.equal(info.roll_policy, oro ? 'median' : 'fixed')
    const { reference } = await call('build_create', record.params)
    const v = await call('build_set_gear', {
      ...reference,
      gear: { 'Weapon 1': { kind: 'unique', name } },
    })
    const src = v.provenance.gear_assumptions.slots['Weapon 1']
    assert.equal(src.source, 'user_provided')
    assert.equal(src.roll, oro ? 50 : null)
    const { audit } = v.data
    const unknown = audit.unsupported_mechanics.map((m: any) => m.mod)
    assert.equal(unknown.length, 4)
    const lines = read(key + '.txt')
      .trim()
      .split(/\r?\n/)
      .slice(10)
      .filter((s) => !s.startsWith('----'))
      .map((s) => s.replace(' (implicit)', ''))
    assert.deepEqual([...unknown, ...audit.parsed_mods['Weapon 1']].sort(), lines.sort())
    assert.equal(audit.calculation_scope, 'parsed_mods_only')
    const skills = oro
      ? { granted_by: 'Weapon 1', gems: [{ name: 'Infernal Step', level: 15 }] }
      : { gems: [{ name: 'Eviscerate', level: 1 }] }
    const active = await call('build_set_skills', { ...v.reference, main: 1, groups: [skills] })
    const { build_id } = reference
    const r = (await call('build_export', { build_id, format: 'code' })).data
    assert.deepEqual(r.unsupported_mechanics, audit.unsupported_mechanics)
    const desktop = parser.parse(read('desktop-' + key + '.xml')).PathOfBuilding2
    const actual = parser.parse(decode(r.code)).PathOfBuilding2
    assert.deepEqual(actual.Items.Item, desktop.Items.Item)
    assert.equal(actual.Build['@_mainSocketGroup'], desktop.Build['@_mainSocketGroup'])
    if (oro) {
      const grants = desktop.Skills.SkillSet.Skill.filter(
        (g: any) => g.Gem['@_nameSpec'] === 'Infernal Step',
      )
      assert.equal(grants.length, 1)
      assert.equal(grants[0].Gem['@_level'], '15')
      assert.match(grants[0]['@_source'], /^Item:/)
      await call(
        'build_set_gear',
        { ...active.reference, gear: { 'Weapon 1': { kind: 'empty' } } },
        'missing_granted_skill',
      )
    }
    const stats = new Map<string, number>(
      actual.Build.PlayerStat.map((s: any) => [s['@_stat'], Number(s['@_value'])]),
    )
    assert.equal(stats.size, oro ? 113 : 114)
    assert.equal(desktop.Build.PlayerStat.length, stats.size)
    for (const s of desktop.Build.PlayerStat) {
      const expected = Number(s['@_value'])
      assert(Math.abs(stats.get(s['@_stat'])! - expected) <= Math.abs(expected) * 0.01, s['@_stat'])
    }
    const back = await call('build_import', { input: r.code })
    assert.deepEqual(back.data.metrics, active.data.metrics)
    assert.deepEqual(back.data.audit.unsupported_mechanics, audit.unsupported_mechanics)
  })
test('seven paired interventions distinguish limited stats, unavailable grants and locked sets', async () => {
  const { reference } = await call('build_create', record.params)
  const hypothesis = JSON.parse(read('infernal-comparisons.json'))
  const { job_id } = (
    await call('build_test_hypothesis', { ...reference, hypothesis, reproducible: true })
  ).data
  for (let i = 0; i < 1000; i++) {
    const r = (await call('job_result', { job_id, partial: true })).data
    if (r.status === 'running') {
      await wait(100)
      continue
    }
    assert.equal(r.status, 'completed', JSON.stringify(r.error))
    const pairs = r.evidence.comparisons
    assert.equal(pairs.length, 7)
    assert.equal(pairs.filter((p: any) => p.partial_delta !== null).length, 5)
    assert(
      pairs.every(
        (p: any) =>
          p.contributes === null && p.delta === null && p.reasons.includes('config_unverified'),
      ),
    )
    assert(pairs[1].reasons.includes('missing_granted_skill'))
    assert(pairs[6].reasons.includes('weapon_set_locked'))
    assert.deepEqual(JSON.parse(JSON.stringify(r.evidence)), record.evidence)
    return
  }
  assert.fail('job not finished')
})
