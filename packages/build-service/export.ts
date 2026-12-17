import type { BuildState, EngineResult } from './contracts.ts'
import { encode } from './codec.ts'
import { reachable } from './editor.ts'
import type { Index } from '../data-index/index.ts'

export function exportBuild(
  format: 'xml' | 'code' | 'build',
  b: BuildState,
  r: EngineResult,
  index: Index,
) {
  const xml = r.xml
  if (format === 'xml') return { xml }
  if (format === 'code') return { xml, code: encode(xml) }
  const guide = structuredClone(r.guide!)
  const warnings = ['game_acceptance_unverified']
  const omitted = new Set([
    'combat_config',
    'calculated_stats',
    'character_level',
    'progression',
    'equipment_provenance',
  ])
  if (Array.isArray(b.runeSlots) && b.runeSlots.some((s) => s['@_runeName'] !== 'None'))
    omitted.add('rune_slots')
  if (Object.keys(b.gear).some((k) => k.startsWith('Jewel '))) omitted.add('passive_jewels')
  if (b.inventory?.length) omitted.add('unequipped_items')
  if (b.extensions?.Notes) omitted.add('build_notes')
  const excluded = b.tree.filter((n) => n.set === 3).map((n) => n.id)
  const filtered = { ...b, tree: b.tree.filter((n) => n.set !== 3) }
  let stop = reachable(filtered, index).size !== filtered.tree.length
  if (b.weapon_set === 3) {
    stop = true
    omitted.add('active_weapon_set_3')
  }
  if (excluded.length) {
    warnings.push('incomplete_tree')
    omitted.add('weapon_set_3')
    guide.passives = guide.passives.filter((p) => p.weapon_set !== 3)
  }
  const ids = new Set(guide.passives.map((p) => p.id))
  if (
    filtered.tree.some((n) => !ids.has(index.nodes.get(n.id)!.stringId!)) ||
    guide.passives.some((p) => p.weapon_set != null && ![0, 1, 2].includes(p.weapon_set))
  ) {
    stop = true
    omitted.add('unmapped_passives')
  }
  if (b.tree.some((n) => n.attribute)) omitted.add('attribute_overrides')
  if (b.groups.length) {
    for (const feature of [
      'gem_level_quality_structured',
      'main_skill_selection',
      'skill_activation_and_sets',
    ])
      omitted.add(feature)
    const meta = new Set(index.db.gems.filter((g) => g.meta).map((g) => g.gameId))
    if (b.groups.some((g) => g.gems.some((v) => index.gem(v.name).meta))) {
      omitted.add('meta_gems')
      guide.skills = guide.skills.filter((g) => !meta.has(g.id))
    }
    const supports = b.groups.flatMap((g) => g.gems.filter((v) => index.gem(v.name).support))
    const mapped = guide.skills.flatMap(
      (s) => (s as { support_skills?: unknown[] }).support_skills ?? [],
    )
    if (mapped.length < supports.length) omitted.add('unmapped_supports')
    if (b.groups.some((g) => g.gems.filter((v) => !index.gem(v.name).support).length > 1))
      omitted.add('additional_active_gems')
    if (guide.skills.length < b.groups.length) omitted.add('unmapped_skill_groups')
  }
  for (const [slot, item] of Object.entries(r.gear)) {
    omitted.add(item.rarity === 'UNIQUE' ? 'unique_rolls_and_variants' : 'rare_item_modifiers')
    if (slot.includes('Set 3')) {
      stop = true
      omitted.add('weapon_set_3_equipment')
    }
  }
  if (Object.keys(r.gear).length) omitted.add('quality_runes_corruption')
  if (guide.inventory_slots.length < Object.keys(b.gear).length) omitted.add('unmapped_item_slots')
  if (stop) warnings.push('guide_suppressed')
  return {
    xml,
    export_format: 'build',
    guide: stop ? null : guide,
    lossy: true,
    excluded_node_ids: excluded,
    omitted_features: [...omitted],
    compatibility_warnings: warnings,
  }
}
