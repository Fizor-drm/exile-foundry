import { ManualStore } from './manual.ts'
import { Mechanics } from './mechanics.ts'
import { Failure, check, type Input } from '../build-service/contracts.ts'
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

export type Passive = {
  id: number
  name: string
  attribute: boolean
  type: string
  links: number[]
  ascendancy?: string
  stringId?: string
  stats: string[]
}
type Asc = { id: number; name: string; root: number; internal: string }
type Gem = {
  id: string
  name: string
  gameId?: string
  variantId?: string
  skillId?: string
  tags: string[]
  description: string
  trigger: boolean
  support: boolean
  meta: boolean
  reservation: boolean
}
type Unique = {
  id: string
  category: string
  name: string
  raw: string
  base: string
  variants: string[]
  level: number | null
  ranges: number[][]
  searchable: boolean
}
export type Catalog = {
  commit: string
  nodes: Passive[]
  classes: { name: string; id: number; root: number; internal: number; ascendancies: Asc[] }[]
  uniques: Unique[]
  gems: Gem[]
  quests: { id: number; name: string; act: number; points?: number; key?: string; options?: string[] }[]
  slots: string[]
  config: Record<string, { type: string; options: (string | number)[] }>
}
export async function catalog(dir: string, commit: string, generate: () => Promise<Catalog>) {
  const path = resolve(dir, 'index-v3-' + commit + '.json')
  if (existsSync(path)) {
    const cached = JSON.parse(readFileSync(path, 'utf8'))
    if (cached.commit === commit) return new Index(cached)
  }
  const db = await generate()
  db.commit = commit
  const idx = new Index(db)
  const temp = path + randomUUID()
  writeFileSync(temp, JSON.stringify(db))
  renameSync(temp, path)
  return idx
}
export class Index {
  manual = new ManualStore()
  mechanics: Mechanics
  db: Catalog
  nodes: Map<number, Passive>
  constructor(db: Catalog) {
    const collator = new Intl.Collator('en', { numeric: true })
    for (const list of [db.classes, db.nodes, db.gems, db.uniques])
      list.sort((a, b) => collator.compare(String(a.id), String(b.id)))
    this.db = db
    this.mechanics = new Mechanics(db)
    this.nodes = new Map(db.nodes.map((n) => [n.id, n]))
    check(
      this.nodes.size === db.nodes.length && db.classes.length && db.uniques.length,
      'engine_version_mismatch',
      'incomplete catalog',
    )
  }
  snapshot(): Index {
    return Object.assign(Object.create(Index.prototype), this, { manual: this.manual.snapshot() })
  }
  find<T extends { name: string; id: string | number }>(rows: T[], name: string, kind: string) {
    const list = rows.filter((r) => r.name === name || String(r.id) === name)
    if (list.length !== 1)
      throw new Failure(
        list.length ? 'ambiguous_' + kind : 'unknown_' + kind,
        name,
        undefined,
        (list.length
          ? list
          : rows.filter((r) => r.name.toLowerCase().includes(name.toLowerCase().slice(0, 3)))
        )
          .slice(0, 10)
          .map((v) => (list.length ? String(v.id) : v.name)),
      )
    return list[0]
  }
  character(name: string, asc?: string | null) {
    const cls = this.find(this.db.classes, name, 'class')
    return { cls, asc: asc ? this.find(cls.ascendancies, asc, 'ascendancy') : null }
  }
  unique(name: string) {
    return this.find(this.db.uniques, name, 'unique')
  }
  gem(name: string) {
    return this.find(this.db.gems, name, 'gem')
  }
  search({ kind, query, limit = 20, offset = 0 }: Input<'build_search'>) {
    const d = this.db
    const rows: { name: string; id?: string | number }[] = {
      class: d.classes,
      ascendancy: d.classes.flatMap((c) => c.ascendancies.map((a) => ({ ...a, class: c.name }))),
      gem: d.gems,
      unique: [
        ...d.uniques.map(({ raw, ...v }) => ({ ...v, origin: 'bundled' })),
        ...this.manual.list(),
      ],
      node: d.nodes,
      quest: d.quests,
      config: Object.entries(d.config).map(([name, v]) => ({ name, ...v })),
      slot: d.slots.map((name) => ({ name })),
    }[kind]
    const hits = rows.filter(
      (v) => v.name.toLowerCase().includes(query.toLowerCase()) || String(v.id) === query,
    )
    return { total: hits.length, results: hits.slice(offset, offset + limit) }
  }
}
