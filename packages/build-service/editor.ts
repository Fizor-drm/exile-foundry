import { resolveManual, parseUnique } from '../data-index/manual.ts'
import {
  check,
  defaults,
  type Allocation,
  type BuildState,
  type Change,
  type Input,
} from './contracts.ts'
import type { Index } from '../data-index/index.ts'

export function roots(b: BuildState, index: Index) {
  const { cls, asc } = index.character(b.class, b.ascendancy)
  return asc ? [cls.root, asc.root] : [cls.root]
}
function allowed(id: number, b: BuildState, index: Index) {
  const n = index.nodes.get(id)
  check(n, 'unknown_node_id', String(id))
  return (
    (!n.ascendancy ||
      n.ascendancy === b.ascendancy ||
      n.ascendancy === index.nodes.get(roots(b, index)[1])?.ascendancy) &&
    (!['ClassStart', 'AscendClassStart'].includes(n.type) || roots(b, index).includes(id))
  )
}
export function reachable(b: BuildState, index: Index) {
  const nodes = new Map(b.tree.map((n) => [n.id, n]))
  const queue = roots(b, index)
  const seen = new Set(queue)
  for (const id of queue) {
    const current = nodes.get(id)!
    for (const next of index.nodes.get(id)!.links) {
      const n = nodes.get(next)
      if (!n || seen.has(next) || (current.set && current.set !== n.set)) continue
      seen.add(next)
      queue.push(next)
    }
  }
  return seen
}
function connect(b: BuildState, index: Index, target: Allocation) {
  const queue = b.tree.filter((n) => !n.set || n.set === target.set).map((n) => n.id)
  const parent = new Map(queue.map((id) => [id, 0]))
  for (const id of queue) {
    if (parent.has(target.id)) break
    for (const next of index.nodes.get(id)!.links) {
      if (parent.has(next) || !allowed(next, b, index) || b.tree.some((n) => n.id === next)) continue
      const node = index.nodes.get(next)!
      if (
        node.type === 'Mastery' ||
        (target.set && (node.ascendancy || ['Keystone', 'Socket'].includes(node.type)))
      )
        continue
      parent.set(next, id)
      queue.push(next)
    }
  }
  check(parent.has(target.id), 'tree_disconnected', String(target.id))
  for (let id = parent.get(target.id)!; parent.get(id); id = parent.get(id)!)
    b.tree.push({ id, set: target.set })
  b.tree.push(target)
}
export function setTree(b: BuildState, index: Index, edit: NonNullable<Change['tree']>) {
  const base = roots(b, index)
  if (edit.weapon_set) b.weapon_set = edit.weapon_set
  if (edit.action === 'replace') b.tree = base.map((id) => ({ id, set: 0 }))
  const requested = new Set<number>()
  for (const input of edit.nodes) {
    const id = input.id
    check(!requested.has(id) && allowed(id, b, index), 'invalid_node', String(id))
    requested.add(id)
    const old = b.tree.find((n) => n.id === id)
    if (edit.action === 'remove') {
      check(old && !base.includes(id), 'invalid_node', String(id))
      b.tree = b.tree.filter((n) => n.id !== id)
      continue
    }
    const n: Allocation = { ...old, ...input, set: input.set ?? old?.set ?? 0 }
    if (input.attribute) n.auto = false
    if (old) Object.assign(old, n)
    else if (edit.action === 'add') connect(b, index, n)
    else b.tree.push(n)
  }
  for (const n of b.tree) {
    if (index.nodes.get(n.id)!.attribute && !n.attribute) {
      n.attribute = edit.auto_attribute ?? 'Strength'
      n.auto = true
    }
  }
  if (edit.action === 'remove' && edit.cascade) {
    const seen = reachable(b, index)
    b.tree = b.tree.filter((n) => seen.has(n.id))
  }
}
export function structural(b: BuildState, index: Index) {
  check([1, 2, 3].includes(b.weapon_set), 'invalid_weapon_set', String(b.weapon_set))
  const ids = new Set(b.tree.map((n) => n.id))
  check(
    ids.size === b.tree.length && roots(b, index).every((id) => ids.has(id)),
    'invalid_tree',
    'tree roots',
  )
  for (const n of b.tree) {
    check(allowed(n.id, b, index), 'invalid_node', String(n.id))
    const p = index.nodes.get(n.id)!
    check(p.attribute === !!n.attribute, 'invalid_node_override', String(n.id))
    check(
      !n.set || (!p.ascendancy && !['ClassStart', 'Keystone', 'Socket'].includes(p.type)),
      'invalid_weapon_set',
      String(n.id),
    )
  }
  for (const slot of Object.keys(b.gear)) {
    if (!slot.startsWith('Jewel ')) continue
    const id = Number(slot.slice(6))
    check(
      slot === 'Jewel ' + id && ids.has(id) && index.nodes.get(id)?.type === 'Socket',
      'invalid_slot',
      slot,
    )
  }
  const seen = reachable(b, index)
  check(
    seen.size === ids.size,
    'tree_disconnected',
    'Disconnected nodes',
    b.tree.filter((v) => !seen.has(v.id)),
  )
  check(b.main >= 1 && b.main <= Math.max(1, b.groups.length), 'invalid_main_skill', String(b.main))
  for (const g of b.groups) {
    check(
      g.gems.length > 0 && (!g.sets || g.sets.length > 0),
      'invalid_gem',
      'Empty group or weapon sets',
    )
    for (const gem of g.gems) index.gem(gem.name)
  }
  if (b.groups.length) {
    const main = b.groups[b.main - 1]
    check(
      main.enabled !== false &&
        (!main.sets || main.sets.includes(b.weapon_set)) &&
        main.gems.some((g) => g.enabled !== false && !index.gem(g.name).support),
      'invalid_main_skill',
      'Main group must have an enabled active gem on the selected set',
    )
  }
  if (b.progression) {
    const p = b.progression
    check(
      p.quests.every((id) => index.db.quests.some((q) => q.id === id && q.act <= p.act)) &&
        new Set(p.quests).size === p.quests.length,
      'invalid_progression',
      'quest IDs',
    )
  }
}

function applyGear(b: BuildState, index: Index, gear: Input<'build_set_gear'>['gear']) {
  for (const [slot, v] of Object.entries(gear)) {
    check(
      /^Jewel [1-9]\d*$/.test(slot) || (index.db.slots.includes(slot) && !slot.includes('Jewel Socket')),
      'invalid_slot',
      slot,
    )
    if (v.kind === 'empty') {
      delete b.gear[slot]
      continue
    }
    const inventory_id = v.inventory_id
    if (v.kind === 'unique') {
      const manual = resolveManual(index, v.name, v.origin)
      check(
        !v.definition_hash || manual?.definition_hash === v.definition_hash,
        'definition_conflict',
        v.name,
      )
      if (manual) {
        check(
          v.variant === undefined && (v.roll === undefined || v.roll === manual.roll),
          'invalid_item',
          'Manual rolls are literal. Supply a new item text for different values.',
        )
        b.gear[slot] = { ...manual, definition: manual.id, inventory_id, unique_name: manual.name }
        continue
      }
      const u = index.unique(v.name)
      check(u.searchable, 'unsupported_mechanics', v.name)
      const roll = v.roll ?? defaults.roll
      const variant =
        v.variant ??
        (u.variants.includes('Current')
          ? 'Current'
          : u.variants.length === 1
            ? u.variants[0]
            : undefined)
      check(variant || !u.variants.length, 'variant_required', u.name, undefined, u.variants)
      check(
        !variant || u.variants.includes(variant),
        'invalid_variant',
        variant ?? '',
        undefined,
        u.variants,
      )
      const lines = u.raw.trim().split('\n')
      const variantIndex = variant ? u.variants.indexOf(variant) + 1 : undefined
      if (variant)
        lines.splice(
          lines.findLastIndex((line) => line.startsWith('Variant: ')) + 1,
          0,
          'Selected Variant: ' + (u.variants.indexOf(variant) + 1),
        )
      const raw =
        'Rarity: UNIQUE\n' +
        lines
          .map((line) =>
            /\(-?[\d.]+--?[\d.]+\)/.test(line) && !line.startsWith('Variant:')
              ? '{range:' + roll / 100 + '}' + line
              : line,
          )
          .join('\n')
      b.gear[slot] = {
        raw,
        source: 'template',
        roll,
        variant,
        variantIndex,
        inventory_id,
        unique_name: u.name,
      }
    } else {
      if (v.kind === 'manual' && /^Rarity: Unique\r?$/im.test(v.text.trim())) {
        const manual = parseUnique({ text: v.text }, index)
        b.gear[slot] = { ...manual, definition: manual.id, inventory_id, unique_name: manual.name }
        continue
      }
      if (v.kind === 'template')
        check(![v.base, ...v.mods].some((s) => /[\r\n]/.test(s)), 'invalid_item', slot)
      const raw =
        v.kind === 'manual'
          ? v.text.trim()
          : ['Rarity: RARE', 'Template Ward', v.base, ...v.mods].join('\n')
      check(/^(Item Class: [^\n]+\n)?Rarity: Rare\r?\n/i.test(raw), 'invalid_item', slot)
      b.gear[slot] = {
        raw,
        inventory_id,
        template_id: v.template_id,
        source: v.kind === 'manual' ? 'user_provided' : 'template',
        roll: null,
      }
    }
  }
}
export function apply(b: BuildState, index: Index, c: Change) {
  if (c.tree) setTree(b, index, c.tree)
  if (c.gear) applyGear(b, index, c.gear)
  if (c.skills) {
    b.groups = structuredClone(c.skills.groups)
    b.main = c.skills.main
  }
  for (const d of c.downgrades ?? []) {
    const gem = b.groups[d.group - 1]?.gems[d.gem - 1]
    check(d.disclosed && gem && gem.level > d.to, 'invalid_gem', 'Explicit downgrade required')
    gem.level = d.to
  }
  if (c.config) {
    if (c.config.reset) {
      b.conditions = []
      b.customMods = undefined
    }
    const inputs = new Map(b.conditions.map((v) => [v.key, v]))
    if (c.config.scenario) {
      b.scenario = c.config.scenario
      for (const [key, v] of inputs) if (v.source === 'scenario') inputs.delete(key)
      if (b.scenario !== 'user_defined') {
        inputs.set('enemyIsBoss', {
          key: 'enemyIsBoss',
          value: b.scenario.startsWith('boss_') ? 'Pinnacle' : 'None',
          source: 'scenario',
        })
      }
    }
    for (const v of c.config.conditions) {
      const option = index.db.config[v.key]
      check(
        Object.hasOwn(index.db.config, v.key) &&
          !v.key.startsWith('quest') &&
          v.key !== 'resistancePenalty',
        'unknown_config',
        v.key,
      )
      check(
        option.type === 'check'
          ? typeof v.value === 'boolean'
          : option.type === 'list'
            ? option.options.some((x) => x === v.value)
            : typeof v.value === 'number',
        'invalid_config',
        v.key,
      )
      check(v.source !== 'build_mechanic' || v.evidence?.length, 'missing_evidence', v.key)
      inputs.set(v.key, v)
    }
    b.conditions = [...inputs.values()]
  }
  structural(b, index)
}
export function create(i: Input<'build_create'>, index: Index) {
  const { cls, asc } = index.character(i.class, i.ascendancy)
  const b: BuildState = {
    class: cls.name,
    ascendancy: asc?.name ?? null,
    secondary: null,
    level: i.level,
    league: i.league ?? null,
    progression: i.progression ?? null,
    tree: [],
    weapon_set: 1,
    groups: [],
    main: 1,
    gear: {},
    scenario: 'baseline',
    conditions: [{ key: 'enemyIsBoss', value: 'None', source: 'scenario' }],
  }
  b.tree = roots(b, index).map((id) => ({ id, set: 0 }))
  apply(b, index, { gear: i.gear })
  return b
}
