import { Pool, lock } from '../packages/engine-adapter/pool.ts'
import { catalog } from '../packages/data-index/index.ts'
import { read, write } from '../packages/build-service/codec.ts'
import { validate } from '../packages/build-service/validation.ts'
import { readFileSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import assert from 'node:assert/strict'
const pool = new Pool()
const w = pool.interactive
function load() {
  const cores = cpus()
  return { idle: cores.reduce((n, c) => n + c.times.idle, 0), time: performance.now() * cores.length }
}
try {
  const index = await catalog('.local', lock.commit, () => w.request({ op: 'index' }, 60000))
  const b = read({ input: readFileSync('tests/fixtures/complex.xml', 'utf8') }, index)
  const samples = [],
    expected = new Map()
  const started = new Date()
  for (const baseline of [true, false]) {
    await w.stop()
    let previous
    for (let i = 0; i < 100; i++) {
      const system = load()
      const t = performance.now()
      b.tree.find((n) => n.id === 22419)!.attribute = i % 2 ? 'Intelligence' : 'Strength'
      const xml = write(b, index)
      const a = performance.now()
      const starts = w.starts
      const v = await w.request({
        op: 'load',
        xml,
        previous,
        tree: i % 10 ? b.tree : undefined,
        baseline,
      })
      const end = performance.now()
      validate(b, v, index, 'interactive')
      const done = performance.now()
      const sys = load()
      previous = v.xml
      const p = v.profile
      const boot = starts === w.starts ? 0 : w.boot_ms
      const bootCpu = boot ? w.boot_cpu : 0
      samples.push({
        baseline,
        i,
        method: v.method,
        ms: done - t,
        write: a - t,
        validate: done - end,
        boot,
        bootCpu,
        ...p,
        ipc: end - a - p.tree - p.engine - p.output - boot,
        idle: (sys.idle - system.idle) / (sys.time - system.time),
      })
      if (!expected.has(i % 2)) expected.set(i % 2, v.stats)
      assert.deepEqual(v.stats, expected.get(i % 2))
      if (v.method === 'full' && i % 2 === 0) {
        // Enable an independent full reference for the other state in the companion benchmark.
        assert.equal(v.stats.Str, expected.get(0).Str)
      }
    }
    const sum = Object.fromEntries(
      ['ms', 'write', 'validate', 'boot', 'bootCpu', 'tree', 'engine', 'output', 'cpu', 'ipc'].map(
        (k) => [k, samples.filter((s) => s.baseline === baseline).reduce((n, s) => n + s[k], 0)],
      ),
    )
    console.log(baseline, sum)
    writeFileSync(
      'docs/phase1b-profile.json',
      JSON.stringify({ started, commit: lock.commit, node: process.version, samples }, null, 2) + '\n',
    )
  }
  const v = await w.request({ op: 'load', xml: write(b, index) })
  assert.deepEqual(v.stats, expected.get(1))
} finally {
  await pool.close()
}
