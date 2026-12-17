import type { BuildState, EngineResult, Input } from './contracts.ts'
import type { Index } from '../data-index/index.ts'
type Constraints = NonNullable<Input<'build_generate_start'>['constraints']>
export function controls(b: BuildState, r: EngineResult, index: Index, c: Constraints = {}) {
  const buttons: { group: number; skill: string; kind: string; boss_only: boolean }[] = []
  const ignored: string[] = []
  let charges = false,
    unknown = false
  b.groups.forEach((g, i) => {
    if (g.enabled === false || (g.sets && !g.sets.includes(b.weapon_set))) return
    const gems = g.gems.filter((v) => v.enabled !== false).map((v) => index.gem(v.name))
    const auto = gems.some((v) => v.meta || (v.support && v.trigger))
    for (const v of gems) {
      const tags = v.tags
      if (v.support) continue
      if (v.reservation || v.meta || auto || tags.includes('Triggered')) {
        ignored.push(v.name)
        continue
      }
      if (!tags.length) unknown = true
      if (tags.some((t) => /RequiresCharges|ConsumesCharges|ConsumesCombo|RequiresCombo/.test(t)))
        charges = true
      const kind =
        i + 1 !== b.main && tags.some((t) => ['Travel', 'Movement', 'DodgeReplacement'].includes(t))
          ? 'movement'
          : tags.some((t) => ['Buff', 'Curse', 'Warcry', 'Debuff', 'Mark'].includes(t))
            ? 'buff_debuff'
            : 'main'
      buttons.push({
        group: i + 1,
        skill: v.name,
        kind,
        boss_only: c.boss_only_groups?.includes(i + 1) ?? false,
      })
    }
  })
  const count = (kind: string, boss: boolean) =>
    buttons.filter((x) => x.kind === kind && (boss || !x.boss_only)).length
  const breakdown = (boss: boolean) => {
    const main = count('main', boss),
      buff_debuff = count('buff_debuff', boss),
      movement = count('movement', boss),
      combo = c.combo_actions ?? 0
    return {
      main,
      buff_debuff,
      movement,
      combo,
      operation_count: unknown ? null : main + buff_debuff + combo + (c.count_movement ? movement : 0),
    }
  }
  const mapping = breakdown(false),
    boss = breakdown(true)
  const s = r.stats,
    regen = s.ManaRegenRecovery,
    cost = s.ManaPerSecondCost
  const resource_sustain =
    regen == null || cost == null
      ? 'unknown'
      : regen < cost
        ? 'insufficient'
        : charges || s.LifePerSecondCost !== 0 || s.RageCost !== 0 || s.ESPerSecondCost !== 0 || unknown
          ? 'unknown'
          : 'sustained'
  const selected = b.groups[b.main - 1]?.gems.find(
    (v) => v.enabled !== false && !index.gem(v.name).support,
  )
  const usable = selected && index.gem(selected.name).tags.includes('UsableWhileMoving')
  return {
    operation_count: mapping.operation_count,
    mapping,
    boss,
    buttons,
    ignored,
    count_movement: c.count_movement ?? false,
    source: 'PoB2 skillTypes + declared combo_actions/boss_only_groups',
    holdable: 'unknown',
    aim_requirement: 'unknown',
    setup_actions: 'unknown',
    maintenance_actions: 'unknown',
    resource_sustain,
    resource_basis: {
      source: 'PoB2 mainOutput, main skill only',
      regen,
      cost,
      charge_balance: charges ? 'unknown' : null,
      life_cost: s.LifePerSecondCost,
      rage_cost: s.RageCost,
      es_cost: s.ESPerSecondCost,
    },
    movement_compatibility: usable ? 'UsableWhileMoving' : 'unknown',
    passive_playstyle: 'unknown',
  }
}
export function concept(b: BuildState, index: Index, r: EngineResult, c: Constraints = {}) {
  const n = controls(b, r, index, c).operation_count
  const s = r.stats
  const stats = [
    s.Armour === 0 ? 0 : s.Armour == null ? null : s.PhysicalDamageReduction,
    s.Evasion === 0 ? 0 : s.Evasion == null ? null : s.EvadeChance,
    s.EnergyShield,
  ]
  // Presence only: raw armour, evasion and ES have different units.
  const defence = stats.some((x) => x == null)
    ? 'unknown'
    : ['armour', 'evasion', 'es'].filter((_, i) => stats[i]! > 0).join('+') || 'unknown'
  return {
    class: b.class,
    ascendancy: b.ascendancy ?? 'unknown',
    skill:
      b.groups[b.main - 1]?.gems
        .filter((g) => g.enabled !== false && !index.gem(g.name).support)
        .map((g) => index.gem(g.name).id)
        .sort()
        .join('|') || 'unknown',
    uniques: Object.values(b.gear)
      .filter((g) => /Rarity: UNIQUE/i.test(g.raw))
      .map((g) => g.raw.split(/\r?\n/)[1])
      .sort()
      .join('|'),
    keystones: b.tree
      .filter((n) => index.nodes.get(n.id)?.type === 'Keystone')
      .map((n) => n.id)
      .sort()
      .join('|'),
    defence,
    operations: n === null ? 'unknown' : n === 0 ? '0' : n === 1 ? '1' : n === 2 ? '2' : '3+',
  }
}
export type Concept = ReturnType<typeof concept>
export function distance(a: Concept, b: Concept) {
  const keys = (Object.keys(a) as (keyof Concept)[]).filter(
    (k) => a[k] !== 'unknown' && b[k] !== 'unknown',
  )
  return keys.length ? keys.filter((k) => a[k] !== b[k]).length / keys.length : null
}
export function inactive(b: BuildState, r: EngineResult) {
  return Object.keys(b.gear).filter((slot) => {
    if (
      slot.startsWith('Weapon ') &&
      (slot.endsWith(' Swap') ? 2 : slot.endsWith(' Set 3') ? 3 : 1) !== b.weapon_set
    )
      return false
    return r.gear[slot]?.active === false
  })
}
