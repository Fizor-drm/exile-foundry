import { Pool, lock } from '../packages/engine-adapter/pool.ts'
import { catalog } from '../packages/data-index/index.ts'
import { defaults } from '../packages/build-service/contracts.ts'
import { read, write } from '../packages/build-service/codec.ts'
import { validate } from '../packages/build-service/validation.ts'
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { cpus } from 'node:os'
import assert from 'node:assert/strict'
const pool = new Pool()
const source = readFileSync('tests/fixtures/complex.xml', 'utf8')
const w = pool.interactive
function sample() {
  return JSON.parse(
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        'Get-Process -Id ' +
          w.child!.pid +
          ' | Select-Object Id,WorkingSet64,PeakWorkingSet64,PrivateMemorySize64 | ConvertTo-Json',
      ],
      { encoding: 'utf8' },
    ),
  )
}
try {
  const db = await catalog('.local', lock.commit, () => w.request({ op: 'index' }, 60000))
  const model = read({ input: source }, db)
  const runs = []
  const values = new Map<number, unknown>()
  for (const mix of [true, false]) {
    await w.stop()
    const t = performance.now()
    await w.start()
    const startup_ms = performance.now() - t
    const memory = [{ step: 0, ...sample() }],
      samples = [],
      count = defaults.evaluations
    let previous,
      elapsed = 0
    for (let i = 0; i < count; i++) {
      const start = performance.now()
      model.tree.find((v) => v.id === 22419)!.attribute = i % 2 ? 'Intelligence' : 'Strength'
      const v = await w.request({
        op: 'load',
        xml: write(model, db),
        previous,
        tree: mix && i % 10 ? model.tree : undefined,
      })
      validate(model, v, db, 'interactive')
      previous = v.xml
      const ms = performance.now() - start
      elapsed += ms
      samples.push({ method: v.method, ms })
      if (values.has(i % 2)) assert.deepEqual(v.stats, values.get(i % 2))
      else values.set(i % 2, v.stats)
      if (w.count === w.limit || i === defaults.evaluations - 1)
        memory.push({ step: i + 1, ...sample() })
    }
    const sorted = samples.map((s) => s.ms).sort((a, b) => a - b)
    const run = {
      mix,
      startup_ms,
      elapsed,
      including_startup: elapsed + startup_ms,
      median: (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2,
      p95: sorted[Math.ceil(count * 0.95) - 1],
      memory,
      edits: samples.filter((v) => v.method === 'in_place').length,
    }
    console.log(run)
    runs.push({ ...run, samples })
  }
  writeFileSync(
    'docs/phase1a-benchmark.json',
    JSON.stringify(
      {
        date: new Date(),
        patch: '1.0',
        league: null,
        config_scenario: 'user_defined',
        gear_assumptions: 'synthetic desktop fixture',
        price: null,
        price_source: null,
        pob_version: lock.commit,
        cpu: cpus()[0].model,
        node: process.version,
        defaults,
        runs,
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await pool.close()
}
