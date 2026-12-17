import type { Catalog } from './index.ts'
import { check, type Input } from '../build-service/contracts.ts'
type Source = Input<'build_find_synergies'>['source']
type Role = NonNullable<Input<'build_search_mechanics'>['role']>
type Entry = {
  source: Source
  id: string | number
  name: string
  text: string
  tags: string[]
  mechanic: string
  role: Role
  unsupported_mechanics: string[]
}
const key = (v: string) =>
  v
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/charges$/, 'charge')
const resources =
  /\b(?:(?:frenzy|endurance|power) charges?|(?:lightning|cold|fire) infusion|rage|mana|spirit|energy shield|energy|combo|poison|ignite|shock|freeze|bleeding|cooldown|trigger)\b/gi
const roles: Role[] = ['generator', 'consumer', 'trigger', 'frequency']
function classify(text: string, term: string) {
  const roles = new Set<Role>()
  const at = text.toLowerCase().indexOf(term.toLowerCase())
  const before = text.slice(0, at)
  if (/\b(gain[s]?|generat(?:e|es|ing)|recover[s]?|grant[s]?|restore[s]?)\b[^.;]{0,42}$/i.test(before))
    roles.add('generator')
  if (/\b(consumes?|spends?|costs?|uses?)\b[^.;]{0,38}$/i.test(before)) roles.add('consumer')
  if (/\b(trigger[s]?|when|whenever|on consuming|consumed|spent|on use)\b/i.test(text))
    roles.add('trigger')
  if (/cooldown recovery|increased .*speed|duration|frequency|chance .*gain|generation rate/i.test(text))
    roles.add('frequency')
  if (!roles.size) roles.add('related')
  return roles
}
export class Mechanics {
  private terms = new Map<string, Entry[]>()
  private elements = new Map<string, Set<string>>()
  commit: string
  constructor(db: Catalog) {
    this.commit = db.commit
    const add = (source: Source, id: string | number, name: string, lines: string[], tags: string[]) => {
      const element = source + ':' + id
      if (!this.elements.has(element)) this.elements.set(element, new Set())
      function unique(v: string[]) {
        return [...new Set(v)]
      }
      for (const text of lines) {
        const terms = unique([...(text.match(resources) ?? []), ...tags])
        for (const term of terms) {
          const mechanic = key(term)
          const matches = text.toLowerCase().includes(term.toLowerCase())
            ? classify(text, term)
            : new Set<Role>(['related'])
          for (const role of matches) {
            const row = {
              source,
              id,
              name,
              text,
              tags,
              mechanic,
              role,
              unsupported_mechanics:
                role === 'related' ||
                role === 'frequency' ||
                role === 'trigger' ||
                matches.size > 1 ||
                /cannot|instead|unless|\bif\b|\bwhile\b|\bchance\b|\bnot\b/i.test(text)
                  ? ['ambiguous_or_conditional_text']
                  : [],
            }
            const list = this.terms.get(mechanic) ?? []
            list.push(row)
            this.terms.set(mechanic, list)
            this.elements.get(element)!.add(mechanic)
          }
        }
      }
    }
    for (const g of db.gems) add('skill', g.id, g.name, [g.description], g.tags)
    for (const u of db.uniques) {
      const lines = u.raw
        .split('\n')
        .slice(2)
        .filter((s) => s.trim() && !/^(Variant|League|Implicits|Requires Level)/.test(s))
      for (const line of lines) {
        const tags = [...line.matchAll(/\{tags:([^}]+)\}/g)].flatMap((m) => m[1].split(','))
        add('unique', u.id, u.name, [line], tags)
      }
    }
    for (const p of db.nodes)
      add(
        p.ascendancy ? 'ascendancy' : p.type === 'Keystone' ? 'keystone' : 'passive',
        p.id,
        p.name,
        p.stats,
        [p.type],
      )
  }
  search(q: Input<'build_search_mechanics'>) {
    const term = key(q.mechanic)
    const hits = (this.terms.get(term) ?? []).filter(
      (x) => (!q.role || x.role === q.role) && (!q.sources || q.sources.includes(x.source)),
    )
    const offset = q.offset ?? 0
    return {
      commit: this.commit,
      classification: 'effect-text-v1',
      static_only: true,
      total: hits.length,
      items: hits.slice(offset, offset + (q.limit ?? 30)),
    }
  }
  chain(q: Input<'build_find_synergies'>) {
    const terms = this.elements.get(q.source + ':' + q.id)
    check(terms, 'unsupported_mechanics', 'Unknown source or ID')
    const keys = [...terms].filter((k) =>
      q.mechanic ? k === key(q.mechanic) : this.terms.get(k)?.some((x) => x.role !== 'related'),
    )
    return {
      commit: this.commit,
      static_only: true,
      classification: 'effect-text-v1',
      chains: keys.map((mechanic) => ({
        mechanic,
        stages: roles
          .map((role) => this.search({ mechanic, role, limit: q.limit ?? 8 }))
          .map((s, i) => ({ role: roles[i], total: s.total, items: s.items })),
      })),
    }
  }
}
