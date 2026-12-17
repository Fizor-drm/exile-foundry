import { readFileSync, writeFileSync } from 'node:fs'
import { Pool, lock } from '../packages/engine-adapter/pool.ts'
import { catalog } from '../packages/data-index/index.ts'
import { Service } from '../packages/build-service/service.ts'
import { market, type Tool } from '../packages/build-service/contracts.ts'
import { setTimeout as wait } from 'node:timers/promises'
const pool = new Pool()
const read = (f: string) => readFileSync('tests/fixtures/' + f, 'utf8')
try {
  const index = await catalog('.local', lock.commit, () =>
    pool.interactive.request({ op: 'index' }, 60000),
  )
  const svc = new Service(index, pool.interactive, market, pool.search)
  async function call(tool: Tool, args: object) {
    const r = await svc.call(tool, args)
    if (!r.ok) throw Error(JSON.stringify(r.error))
    return r as { reference: { build_id: string; revision: number }; data: any }
  }
  const params = {
    class: 'Warrior',
    level: 95,
    progression: { act: 1, quests: [], ascendancy_points: 0 },
    gear: {
      Helmet: {
        kind: 'template',
        base: 'Twig Circlet',
        mods: ['+200 to Strength', '+150 to Dexterity', '+50 to Intelligence'],
      },
    },
  }
  const { reference } = await call('build_create', params)
  for (const key of ['oro', 'greentusk']) {
    const text = read(key + '.txt')
    const { name } = (
      await call('build_define_unique', { text, roll_policy: key === 'oro' ? 'median' : 'fixed' })
    ).data
    const start = await call('build_create', {
      ...params,
      gear: { ...params.gear, 'Weapon 1': { kind: 'unique', name } },
    })
    console.log(key, start.data.audit.unsupported_mechanics, start.data.audit.parsed_mods)
    const v = await call('build_set_skills', {
      ...start.reference,
      main: 1,
      groups: [
        key === 'oro'
          ? { granted_by: 'Weapon 1', gems: [{ name: 'Infernal Step', level: 15 }] }
          : { gems: [{ name: 'Eviscerate', level: 1 }] },
      ],
    })
    const out = (await call('build_export', { build_id: v.reference.build_id, format: 'code' })).data
    writeFileSync('.local/desktop/' + key + '.code', out.code)
    writeFileSync('.local/' + key + '-manual.xml', out.xml)
    console.log(v.data.metrics.offence)
    const back = await call('build_import', { input: out.code })
    console.log('back', back.data.metrics.offence)
  }
  const hypothesis = JSON.parse(read('infernal-comparisons.json'))
  const { job_id } = (
    await call('build_test_hypothesis', { ...reference, hypothesis, reproducible: true })
  ).data
  for (;;) {
    const r = (await call('job_result', { job_id, partial: true })).data
    if (r.status === 'running') {
      await wait(100)
      continue
    }
    if (r.status !== 'completed') throw Error(JSON.stringify(r.error))
    for (const c of r.evidence.comparisons)
      console.log(
        c.label,
        c.reason,
        c.with?.metrics?.offence,
        c.without?.metrics?.offence,
        c.errors,
        c.partial_delta,
      )
    writeFileSync(
      'docs/phase1c5-evidence.json',
      JSON.stringify(
        {
          commit: lock.commit,
          params,
          definitions: ['oro', 'greentusk'].map((k, i) => ({
            text: read(k + '.txt')
              .replaceAll('\r\n', '\n')
              .trim(),
            source: 'user_provided',
            roll_policy: i ? 'fixed' : 'median',
          })),
          config_available: [
            'useFrenzyCharges',
            'overrideFrenzyCharges',
            'conditionGainedFrenzyChargeRecently',
            'conditionParriedRecently',
          ].filter((k) => index.db.config[k]),
          evaluations: r.evaluations,
          cache_hits: r.cache_hits,
          price: null,
          price_source: null,
          evidence: r.evidence,
        },
        null,
        2,
      ) + '\n',
    )
    break
  }
} finally {
  await pool.close()
}
