import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { z } from 'zod'
import { createHash, randomUUID } from 'node:crypto'
import { check, schemas, type Input, type Gear } from '../build-service/contracts.ts'
import type { Index } from './index.ts'

type Definition = Input<'build_define_unique'>
export function parseUnique(input: Definition, index: Index) {
  const lines = input.text
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (/^Item Class: /i.test(lines[0])) lines.shift()
  const [rarity, name, base, ...body] = lines
  check(
    /^Rarity: Unique$/i.test(rarity) && name && name.length <= 250 && base && body.length,
    'invalid_item',
    'Expected English unique item text',
  )
  const grants: NonNullable<Gear['grants']> = []
  const implicit: string[] = [],
    mods: string[] = []
  let requirements = false
  for (const line of body) {
    if (/^----+$/.test(line)) {
      requirements = false
      continue
    }
    if (line === 'Requirements:') {
      requirements = true
      continue
    }
    // The base already provides the requirements. PoB reads copied Str/Dex rows as mods.
    if (requirements && /^(?:Str(?:ength)?|Dex(?:terity)?|Int(?:elligence)?):\s*\d+$/i.test(line))
      continue
    const clean = line.replace(/ \(implicit\)$/i, '')
    if (/^Grants Skill:/i.test(clean)) {
      const m = /^Grants Skill: (?:Level (\d+) )?(.+)$/i.exec(clean)
      check(m, 'unknown_gem', line)
      const gem = index.gem(m[2])
      check(!gem.support && gem.skillId, 'unknown_gem', line)
      grants.push({ name: gem.name, level: m[1] ? Number(m[1]) : null })
    }
    if (clean !== line) implicit.push(clean)
    else mods.push(line)
  }
  const raw = ['Rarity: UNIQUE', name, base, 'Implicits: ' + implicit.length, ...implicit, ...mods].join(
    '\n',
  )
  const roll_policy = input.roll_policy ?? 'fixed'
  return {
    definition_hash: createHash('sha256')
      .update(JSON.stringify([raw, roll_policy]))
      .digest('hex'),
    id: 'manual:' + name,
    name,
    base,
    raw,
    grants,
    roll_policy,
    roll: roll_policy === 'median' ? 50 : null,
    source: 'user_provided' as const,
    origin: 'manual' as const,
    price: null,
    price_source: null,
  }
}
const event = z.strictObject({
  name: z.string(),
  changed_at: z.iso.datetime(),
  before: schemas.build_define_unique,
  after: schemas.build_define_unique,
})
export class ManualStore {
  private changes: z.infer<typeof event>[] = []
  history(name: string) {
    return this.changes.filter((c) => c.name === name)
  }
  private path?: string
  private rows = new Map<string, Definition>()
  private items = new Map<string, ReturnType<typeof parseUnique>>()
  load(path: string, index: Index) {
    this.path = path
    if (!existsSync(path)) return
    const data = JSON.parse(readFileSync(path, 'utf8'))
    this.changes = Array.isArray(data) ? [] : event.array().parse(data.history)
    for (const v of schemas.build_define_unique.array().parse(Array.isArray(data) ? data : data.current))
      this.define(v, index, false)
  }
  define(input: Definition, index: Index, save = true, replace?: string) {
    const item = parseUnique(input, index)
    const old = this.items.get(item.name)
    if (replace) check(old && item.name === replace, 'unknown_unique', replace)
    if (old?.definition_hash === item.definition_hash) return old
    check(!old || replace, 'definition_conflict', item.name)
    const history = old
      ? [
          ...this.changes,
          {
            name: item.name,
            changed_at: new Date().toISOString(),
            before: this.rows.get(item.name)!,
            after: input,
          },
        ]
      : this.changes
    const current = new Map(this.rows).set(item.name, input)
    if (save && this.path) {
      const temp = this.path + '.' + randomUUID()
      writeFileSync(temp, JSON.stringify({ current: [...current.values()], history }, null, 2))
      renameSync(temp, this.path)
    }
    this.rows = current
    this.changes = history
    this.items.set(item.name, item)
    return item
  }
  find(name: string) {
    return (
      this.items.get(name) ?? (name.startsWith('manual:') ? this.items.get(name.slice(7)) : undefined)
    )
  }
  snapshot() {
    const copy = new ManualStore()
    copy.items = new Map(this.items)
    return copy
  }
  list() {
    return [...this.items.values()]
  }
}
export function resolveManual(index: Index, name: string, origin?: 'bundled' | 'manual') {
  if (
    origin === 'bundled' ||
    (!origin && index.db.uniques.some((u) => u.id === name || u.name === name))
  )
    return
  const item = index.manual.find(name)
  if (origin === 'manual') check(item, 'unknown_unique', name)
  return item
}
