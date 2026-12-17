import { readFileSync } from 'node:fs'
import { lock, Pool } from '../packages/engine-adapter/pool.ts'
import { catalog } from '../packages/data-index/index.ts'
import { read, write } from '../packages/build-service/codec.ts'
import { validate } from '../packages/build-service/validation.ts'
const pool = new Pool()
try {
  const index = await catalog('.local', lock.commit, () =>
    pool.interactive.request({ op: 'index' }, 60000),
  )
  const b = read({ input: readFileSync('tests/fixtures/complex.xml', 'utf8') }, index)
  const stripped = structuredClone(b)
  delete stripped.runeSlots
  delete stripped.nodeNotes
  for (const item of Object.values(stripped.gear)) delete item.slotOptions
  const r = await pool.interactive.request({ op: 'load', xml: write(b, index) })
  const tasks = [
    () => write(b, index),
    () => write(stripped, index),
    () => validate(b, r, index, 'interactive'),
  ]
  const elapsed = [0, 0, 0]
  for (let i = 0; i < 1100; i++) {
    for (let j = 0; j < 3; j++) {
      const k = (i + j) % 3
      const start = performance.now()
      tasks[k]()
      if (i >= 100) elapsed[k] += performance.now() - start
    }
  }
  console.log(
    'ms per 100 (retained, stripped, all checks)',
    elapsed.map((ms) => ms / 10),
  )
} finally {
  await pool.close()
}
