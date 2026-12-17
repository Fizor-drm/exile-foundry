import { check, Failure, type BuildState, type EngineResult, type Mode } from './contracts.ts'
import type { Index } from '../data-index/index.ts'

export type Constraints = {
  allow_partial?: boolean
  min_resist?: number
  min_dps?: number
  min_ehp?: number
  max_price?: number
  max_operations?: number
}
export function validate(
  b: BuildState,
  r: EngineResult,
  index: Index,
  mode: Mode,
  limits: Constraints = {},
) {
  const output = r.stats
  const p = b.progression
  const rewards = p
    ? index.db.quests.filter((q) => p.quests.includes(q.id)).reduce((a, q) => a + (q.points ?? 0), 0)
    : null
  const [total, asc, , sockets, ...sets] = r.points
  const shared = sets.reduce((a, x) => a + x, 0) - Math.max(...sets)
  const points = {
    normal: { used: total - shared, budget: rewards === null ? null : b.level - 1 + rewards + r.extra },
    ascendancy: { used: asc, budget: p?.ascendancy_points ?? null },
    secondary: null,
    weapon_sets: {
      used: sets,
      budget: rewards === null ? null : rewards + r.converted,
      shared,
      unlocked: r.weaponSets,
    },
    sockets,
  }
  const issues: { code: string; context: string; missing: number | null }[] = []
  function need(code: string, context: string, actual: number | null, required: number | null) {
    if (actual == null || required == null)
      issues.push({ code: 'indeterminate', context, missing: null })
    else if (actual < required) issues.push({ code, context, missing: required - actual })
  }
  const unsupported_mechanics = Object.entries(r.gear).flatMap(([slot, item]) =>
    item.unsupported.map((mod) => ({ slot, mod })),
  )
  const actual = new Map(r.nodes.map((n) => [n.id, n]))
  for (const n of b.tree) {
    const result = actual.get(n.id)
    check(result && result.set === n.set, 'invalid_node', String(n.id))
    check(!n.attribute || n.attribute === result.attribute, 'invalid_node_override', String(n.id))
  }
  check(
    b.weapon_set <= r.weaponSets && (!sets[2] || r.weaponSets === 3),
    'weapon_set_locked',
    'AdditionalWeaponSet required',
  )
  if (r.weaponSets < 3)
    check(
      !Object.keys(b.gear).some((k) => k.endsWith(' Set 3')) &&
        !b.groups.some((g) => g.sets?.length === 1 && g.sets[0] === 3),
      'weapon_set_locked',
      'AdditionalWeaponSet required',
    )
  for (const [slot, piece] of Object.entries(b.gear)) {
    const item = r.gear[slot]
    if (slot.startsWith('Jewel '))
      check(
        item &&
          ['Ruby', 'Emerald', 'Sapphire'].includes(item.base) &&
          item.rarity === 'RARE' &&
          !item.unsupported.length,
        'unsupported_mechanics',
        slot,
      )
    check(item?.valid, 'invalid_item', slot)
    if (piece.definition) {
      check(item.rarity === 'UNIQUE' && item.base === piece.raw.split('\n')[2], 'invalid_item', slot)
      for (const grant of piece.grants ?? []) {
        check(
          r.gemLevels.some((group) =>
            group.some(
              (g) =>
                g.slot === slot &&
                g.source?.startsWith('Item:') &&
                g.name === grant.name &&
                (grant.level === null || grant.level === g.level),
            ),
          ),
          'missing_granted_skill',
          grant.name,
        )
      }
    }
    if (piece.variantIndex) check(piece.variantIndex === item.variant, 'invalid_variant', slot)
    if (piece.source !== 'user_provided')
      check(item.rarity === (piece.roll == null ? 'RARE' : 'UNIQUE'), 'invalid_item', slot)
    need('equipment_requirement_unmet', slot, b.level, item.level ?? null)
  }
  b.groups.forEach((group, i) =>
    group.gems.forEach((gem, j) => {
      const result = r.gemLevels[i]?.[j]
      if (group.granted_by && j === 0)
        check(
          result?.source?.startsWith('Item:') && result.slot === group.granted_by,
          'missing_granted_skill',
          gem.name,
        )
      check(
        result?.name === index.gem(gem.name).name && result.level === gem.level,
        'invalid_gem',
        gem.name,
      )
      need('gem_level_requirement_unmet', gem.name, b.level, result.required ?? null)
    }),
  )
  for (const [key, used, budget, max] of [
    ['normal', points.normal.used, points.normal.budget, b.level - 1 + r.maxQuests + r.extra],
    ['ascendancy', asc, points.ascendancy.budget, 8],
    ['weapon_sets', Math.max(...sets), points.weapon_sets.budget, r.maxQuests + r.converted],
  ] as const) {
    check(used <= (budget ?? max), 'points_over_budget', key, { used, budget, maximum: max })
  }
  need('spirit_overreserved', 'Spirit', output.SpiritUnreserved, 0)
  for (const a of ['Str', 'Dex', 'Int'])
    need('attribute_requirement_unmet', a, output[a], output['Req' + a])
  const weak = Object.fromEntries(
    ['Fire', 'Cold', 'Lightning', 'Chaos'].map((a) => [
      a,
      output[a + 'Resist'] === null ? null : Math.max(0, 75 - output[a + 'Resist']!),
    ]),
  )
  if (mode === 'final') {
    for (const e of ['Fire', 'Cold', 'Lightning'])
      need('resistance_unmet', e, output[e + 'Resist'], limits.min_resist ?? 75)
    if (limits.min_dps !== undefined)
      need('performance_unmet', 'CombinedDPS', output.CombinedDPS, limits.min_dps)
    if (limits.min_ehp !== undefined)
      need('performance_unmet', 'TotalEHP', output.TotalEHP, limits.min_ehp)
    if (limits.max_price !== undefined)
      issues.push({ code: 'market_unavailable', context: 'price', missing: null })
    if (limits.max_operations !== undefined)
      issues.push({ code: 'indeterminate', context: 'operations', missing: null })
    if (unsupported_mechanics.length && !limits.allow_partial)
      issues.push({ code: 'unsupported_mechanics', context: 'gear', missing: null })
    if (b.conditions.some((c) => c.source === 'unverified'))
      issues.push({ code: 'indeterminate', context: 'config', missing: null })
    if (!p) issues.push({ code: 'indeterminate', context: 'progression', missing: null })
  }
  if (mode !== 'search' && issues.length) throw new Failure(issues[0].code, issues[0].context, issues)
  return {
    points,
    issues,
    unsupported_mechanics,
    calculation_scope: unsupported_mechanics.length ? 'parsed_mods_only' : 'pob_recalculation',
    parsed_mods: Object.fromEntries(Object.entries(r.gear).map(([slot, v]) => [slot, v.parsed])),
    granted_skills: r.gemLevels.flatMap((group) => group.filter((g) => g.source?.startsWith('Item:'))),
    resistance_deficits: weak,
    warnings: [
      ...r.warnings,
      ...(p ? [] : ['progression_unknown_pob_defaults']),
      ...(b.conditions.some((c) => c.source === 'unverified') ? ['unverified_config'] : []),
    ],
    attributes: Object.fromEntries(
      ['Str', 'Dex', 'Int'].map((a) => [a, { value: output[a], required: output['Req' + a] }]),
    ),
    spirit: {
      total: output.Spirit,
      reserved: output.SpiritReserved,
      unreserved: output.SpiritUnreserved,
    },
  }
}
export function metrics(r: EngineResult) {
  const s = r.stats
  return {
    offence: { hit_dps: s.TotalDPS, combined_dps: s.CombinedDPS },
    defence: {
      ehp: s.TotalEHP,
      life: s.Life,
      es: s.EnergyShield,
      physical_max_hit: s.PhysicalMaximumHitTaken,
      fire: s.FireResist,
      cold: s.ColdResist,
      lightning: s.LightningResist,
      chaos: s.ChaosResist,
    },
    resource: {
      mana: s.Mana,
      regen: s.ManaRegenRecovery,
      cost_per_second: s.ManaPerSecondCost,
      spirit: s.Spirit,
      unreserved: s.SpiritUnreserved,
    },
    speed: { actions_per_second: s.Speed, movement_modifier: s.MovementSpeedMod },
    price: null as number | null,
    operations: null as number | null,
    eccentricity: null as Record<string, unknown> | null,
    source: 'PoB2 calcsTab.mainOutput',
  }
}
