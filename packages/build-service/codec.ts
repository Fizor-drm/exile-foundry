import { XMLBuilder, XMLParser, XMLValidator } from 'fast-xml-parser'
import { inflateSync, deflateSync } from 'node:zlib'
import {
  check,
  Failure,
  type Allocation,
  type BuildState,
  type Input,
  type Condition,
  type Group,
} from './contracts.ts'
import type { Index } from '../data-index/index.ts'
import { structural } from './editor.ts'

const options = {
  ignoreAttributes: false,
  parseTagValue: false,
  suppressEmptyNode: true,
  suppressBooleanAttributes: false,
}
const parser = new XMLParser(options)
const builder = new XMLBuilder(options)
const limit = 8_000_000
export const encode = (xml: string) => deflateSync(xml).toString('base64url')
export function decode(input: string) {
  try {
    const raw = input.trim()
    const xml = raw.startsWith('<')
      ? raw
      : inflateSync(Buffer.from(raw, 'base64url'), { maxOutputLength: limit }).toString()
    check(
      xml.length <= limit && !/<!DOCTYPE|<!ENTITY/i.test(xml) && XMLValidator.validate(xml) === true,
      'invalid_build',
      'Invalid XML',
    )
    return xml
  } catch {
    throw new Failure('invalid_build', 'PoB2 XML or deflate/base64url code required')
  }
}
// Dynamic XML values are confined to the I/O boundary.
type Tag = Record<string, any>
function list(v: Tag | Tag[] | undefined): Tag[] {
  return Array.isArray(v) ? v : v ? [v] : []
}
function ids(csv?: string): number[] {
  if (!csv) return []
  check(/^\d+(,\d+)*$/.test(csv), 'invalid_tree', 'Invalid node list')
  return csv.split(',').map(Number)
}
function getCondition(t: Tag): Condition {
  const value =
    t['@_string'] ?? (t['@_number'] !== undefined ? Number(t['@_number']) : t['@_boolean'] === 'true')
  return { key: t['@_name'], value, source: 'user' }
}
export function read(i: Input<'build_import'>, index: Index): BuildState {
  const x = parser.parse(decode(i.input)).PathOfBuilding2
  const spec = x?.Tree?.Spec
  const items = x?.Items?.ItemSet,
    skills = x?.Skills?.SkillSet,
    config = x?.Config?.ConfigSet
  check(x?.Build && spec && !Array.isArray(x.Build), 'invalid_build', 'Build and Tree.Spec required')
  check(
    ![spec, items, skills, config].some(Array.isArray),
    'unsupported_mechanics',
    'Export a single loadout first',
  )
  check(
    spec['@_treeVersion'] === '1_0' && x.Build['@_targetVersion'] === '0_1',
    'unsupported_patch',
    'PoB2 tree 1_0 required',
  )
  check(
    !Array.isArray(spec.Sockets) &&
      !spec.Overrides?.VariantOverride &&
      !spec['@_masteryEffects'] &&
      !spec.Overrides?.AttributeOverride?.other,
    'unsupported_mechanics',
    'Special sockets or overrides cannot be safely edited',
  )
  check(
    ['nil', '0', undefined].includes(spec['@_secondaryAscendClassId']),
    'unknown_ascendancy',
    'secondary',
  )
  const { cls, asc } = index.character(
    x.Build['@_className'],
    x.Build['@_ascendClassName'] === 'None' ? null : x.Build['@_ascendClassName'],
  )
  check(
    (!spec['@_classInternalId'] || Number(spec['@_classInternalId']) === cls.internal) &&
      (!spec['@_ascendancyInternalId'] || spec['@_ascendancyInternalId'] === asc?.internal),
    'invalid_build',
    'Inconsistent internal IDs',
  )
  check(
    Number(spec['@_classId']) === cls.id && Number(spec['@_ascendClassId']) === (asc?.id ?? 0),
    'invalid_build',
    'Inconsistent class IDs',
  )
  check(
    !x.Build.Spectre && !x.Build.BeastCompanion,
    'unsupported_mechanics',
    'Unsupported set or companion',
  )
  const level = Number(x.Build['@_level'])
  check(Number.isInteger(level) && level > 0 && level <= 100, 'invalid_build', 'level')
  const tree: Allocation[] = ids(spec['@_nodes']).map((id) => ({ id, set: 0 }))
  for (const set of [1, 2, 3])
    for (const id of ids(spec['WeaponSet' + set]?.['@_nodes'])) {
      const n = tree.find((n) => n.id === id)
      check(n && !n.set, 'invalid_weapon_set', String(id))
      n.set = set
    }
  for (const attribute of ['Strength', 'Dexterity', 'Intelligence'] as const) {
    for (const id of ids(
      spec.Overrides?.AttributeOverride?.['@_' + attribute.slice(0, 3).toLowerCase() + 'Nodes'],
    )) {
      const n = tree.find((v) => v.id === id)
      check(n && !n.attribute, 'invalid_node_override', String(id))
      n.attribute = attribute
      n.auto = false
    }
  }
  check(
    !Object.keys(spec).some((k) => k.startsWith('WeaponSet') && !/^WeaponSet[123]$/.test(k)),
    'invalid_weapon_set',
    'Unknown weapon set',
  )
  const equipped = new Set<number>()
  const gear: BuildState['gear'] = {}
  const sockets = list(spec.Sockets?.Socket).map((s) => ({
    '@_name': 'Jewel ' + s['@_nodeId'],
    '@_itemId': s['@_itemId'],
  }))
  for (const slot of [...list(items?.Slot), ...sockets]) {
    const id = Number(slot['@_itemId'])
    if (id === 0) continue
    check(!equipped.has(id), 'invalid_item', 'Duplicate equipped item ' + id)
    equipped.add(id)
    const item = list(x.Items?.Item).find((v) => Number(v['@_id']) === id)
    const name = slot['@_name']
    check(
      item?.['#text'] &&
        (index.db.slots.includes(name) || sockets.includes(slot as (typeof sockets)[number])) &&
        !Object.hasOwn(gear, name),
      'invalid_item',
      String(name),
    )
    const { '#text': raw, ...extra } = item
    gear[name] = {
      raw,
      extra,
      slotOptions: slot,
      source: 'user_provided',
      roll: null,
      variant: item['@_variant'],
    }
  }
  const inventory = list(x.Items?.Item)
    .filter((v) => !equipped.has(Number(v['@_id'])))
    .map((item) => {
      const { '#text': raw, ...extra } = item
      check(raw, 'invalid_item', 'Missing inventory item')
      return { raw, extra }
    })
  const groups: Group[] = list(skills?.Skill).map(({ Gem, ...extra }) => ({
    extra,
    granted_by:
      extra['@_source']?.startsWith('Item:') && gear[extra['@_slot']]?.raw.match(/^Rarity: UNIQUE/i)
        ? extra['@_slot']
        : undefined,
    enabled: extra['@_enabled'] !== 'false',
    sets: [1, 2, 3].filter((s) => extra['@_set' + s] !== 'false'),
    gems: list(Gem).map((t) => {
      const gem = index.db.gems.find(
        (g) =>
          (g.gameId === t['@_gemId'] || g.id === t['@_gemId']) &&
          g.name === t['@_nameSpec'] &&
          (!t['@_variantId'] || g.variantId === t['@_variantId']),
      )
      check(gem, 'unknown_gem', String(t['@_nameSpec']))
      const level = Number(t['@_level']),
        quality = Number(t['@_quality'] ?? 0)
      check(
        Number.isInteger(level) && level > 0 && level <= 40 && Number.isFinite(quality),
        'invalid_gem',
        gem.name,
      )
      return { name: gem.id, level, quality, enabled: t['@_enabled'] !== 'false', extra: t }
    }),
  }))
  const b: BuildState = {
    class: cls.name,
    ascendancy: asc?.name ?? null,
    secondary: null,
    level,
    progression: i.progression ?? null,
    league: i.league ?? null,
    tree,
    gear,
    inventory,
    groups,
    weapon_set: Number(items?.['@_weaponSet'] ?? 1),
    main: Number(x.Build['@_mainSocketGroup'] ?? 1),
    conditions: list(config?.Input).map(getCondition),
    scenario: 'user_defined',
    runeSlots: items?.RuneSlot,
    nodeNotes: spec.Notes,
    customMods: config?.CustomModifierBlock,
    extensions: { Notes: x.Notes, Party: x.Party, Calcs: x.Calcs, TreeView: x.TreeView },
  }
  structural(b, index)
  return b
}

function campaign(b: BuildState, index: Index) {
  const p = b.progression
  const map = new Map(b.conditions.map((c) => [c.key, c.value]))
  if (p) {
    map.set('resistancePenalty', -10 * (p.act - 1))
    for (const q of index.db.quests) {
      if (!q.key) continue
      const has = p.quests.includes(q.id)
      if (q.options && has)
        check(
          q.options.includes(p.choices?.[q.id] ?? ''),
          'invalid_progression',
          q.name,
          undefined,
          q.options,
        )
      map.set(q.key, q.options ? (has ? p.choices![q.id] : 'None') : has)
    }
  }
  return Array.from(map, ([name, value]) => ({ '@_name': name, ['@_' + typeof value]: String(value) }))
}
export function write(b: BuildState, index: Index) {
  const { cls, asc } = index.character(b.class, b.ascendancy)
  const attr: Tag = {}
  const spec: Tag = {
    '@_treeVersion': '1_0',
    '@_classId': cls.id,
    '@_classInternalId': cls.internal,
    '@_ascendClassId': asc?.id ?? 0,
    '@_ascendancyInternalId': asc?.internal ?? '',
    '@_nodes': b.tree.map((n) => n.id).join(','),
    Overrides: { AttributeOverride: attr },
  }
  for (const name of ['Strength', 'Dexterity', 'Intelligence']) {
    attr['@_' + name.slice(0, 3).toLowerCase() + 'Nodes'] = b.tree
      .filter((n) => n.attribute === name)
      .map((n) => n.id)
      .join(',')
  }
  for (const s of [1, 2, 3]) {
    const nodes = b.tree.filter((n) => n.set === s)
    if (nodes.length) spec['WeaponSet' + s] = { '@_nodes': nodes.map((n) => n.id).join(',') }
  }
  if (b.nodeNotes) spec.Notes = b.nodeNotes
  const slots = Object.entries(b.gear)
  spec.Sockets = {
    Socket: slots.flatMap(([slot], i) =>
      slot.startsWith('Jewel ') ? [{ '@_nodeId': slot.slice(6), '@_itemId': i + 1 }] : [],
    ),
  }
  function granted(g: Group) {
    if (!g.granted_by) return {}
    const slot = g.granted_by
    const piece = b.gear[slot]
    check(piece, 'missing_granted_skill', slot)
    const [, name, base] = piece.raw.split(/\r?\n/)
    const id = slots.findIndex(([key]) => key === slot) + 1
    return { '@_slot': slot, '@_source': 'Item:' + id + ':' + name + ', ' + base }
  }
  const groups = b.groups.map((g) => ({
    ...g.extra,
    ...granted(g),
    '@_enabled': g.enabled ?? true,
    '@_mainActiveSkill': g.extra?.['@_mainActiveSkill'] ?? 1,
    ...Object.fromEntries([1, 2, 3].map((i) => ['@_set' + i, g.sets?.includes(i) ?? true])),
    Gem: g.gems.map((v) => {
      const gem = index.gem(v.name)
      return {
        '@_enableGlobal1': true,
        '@_enableGlobal2': true,
        ...(v as { extra?: Tag }).extra,
        '@_gemId': gem.gameId,
        '@_skillId': gem.skillId,
        '@_variantId': gem.variantId,
        '@_nameSpec': gem.name,
        '@_level': v.level,
        '@_quality': v.quality ?? 0,
        '@_enabled': v.enabled ?? true,
      }
    }),
  }))
  return builder.build({
    PathOfBuilding2: {
      Build: {
        '@_className': b.class,
        '@_ascendClassName': b.ascendancy ?? 'None',
        '@_level': b.level,
        '@_mainSocketGroup': b.main,
        '@_targetVersion': '0_1',
        '@_characterLevelAutoMode': false,
        '@_viewMode': 'TREE',
      },
      Tree: { '@_activeSpec': 1, Spec: spec },
      Skills: { '@_activeSkillSet': 1, SkillSet: { '@_id': 1, Skill: groups } },
      Items: {
        '@_activeItemSet': 1,
        '@_weaponSet': b.weapon_set,
        Item: [...slots.map(([, g]) => g), ...(b.inventory ?? [])].map((g, i) => ({
          '#text': g.raw,
          ...g.extra,
          '@_id': i + 1,
        })),
        ItemSet: {
          '@_id': 1,
          '@_weaponSet': b.weapon_set,
          Slot: slots
            .map(([slot, g], i) => ({ ...g.slotOptions, '@_name': slot, '@_itemId': i + 1 }))
            .filter((s) => !s['@_name'].startsWith('Jewel ')),
          RuneSlot: b.runeSlots,
        },
      },
      Config: {
        '@_activeConfigSet': 1,
        ConfigSet: { '@_id': 1, Input: campaign(b, index), CustomModifierBlock: b.customMods },
      },
      ...b.extensions,
    },
  })
}
