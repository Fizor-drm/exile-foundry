import { z } from 'zod'
export const defaults = {
  evaluations: 100,
  normal_ms: 30000,
  worker_limit: 40,
  rss_limit_bytes: 1.5 * 1024 ** 3,
  timeout_ms: 15000,
  roll: 50,
} as const
export const repairOrder = ['attribute_path', 'equipment', 'explicit_gem_downgrade'] as const
export type Repair =
  | { kind: (typeof repairOrder)[0 | 1] }
  | { kind: 'explicit_gem_downgrade'; gem: string; from: number; to: number; disclosed: true }
export type Optimality = {
  optimality: 'best_of_evaluated'
  evaluations: number
  visits: number
  budget: number
  method: string
  truncated: boolean
  reason: string | null
}
export type MarketCapability = {
  price_estimates: boolean
  live_listings: boolean
  currency_exchange: boolean
  manual_item_import: boolean
}
export const market: MarketCapability = {
  price_estimates: false,
  live_listings: false,
  currency_exchange: true,
  manual_item_import: true,
}
export type Source = 'live_listing' | 'user_provided' | 'market_estimate' | 'template' | 'unknown'
export type Mode = 'interactive' | 'search' | 'final'
export type Fault = {
  code: string
  message: string
  hint: string
  retry_after?: number | null
  context?: unknown
  candidates?: string[]
}
export class Failure extends Error {
  fault: Fault
  constructor(
    code: string,
    message: string,
    context?: unknown,
    candidates?: string[],
    hint = '入力と現在の revision を確認してください',
  ) {
    super(message)
    this.fault = { code, message, hint, context, candidates }
  }
}
export function check(
  ok: unknown,
  code: string,
  message: string,
  context?: unknown,
  candidates?: string[],
): asserts ok {
  if (!ok) throw new Failure(code, message, context, candidates)
}
const name = z.string().trim().min(1).max(250)
const id = z.int().positive()
const set = z.int().min(0).max(3)
export const attr = z.enum(['Strength', 'Dexterity', 'Intelligence'])
const allocation = z.strictObject({ id, set: set.optional(), attribute: attr.optional() })
const gem = z.strictObject({
  name,
  level: id.max(40),
  quality: z.int().min(0).max(30).optional(),
  enabled: z.boolean().optional(),
})
const group = z.strictObject({
  granted_by: name.optional(),
  gems: z.array(gem).min(1).max(12),
  enabled: z.boolean().optional(),
  sets: z.array(id.max(3)).min(1).optional(),
})
const piece = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('unique'),
    inventory_id: name.optional(),
    definition_hash: name.optional(),
    origin: z.enum(['bundled', 'manual']).optional(),
    name,
    roll: z.number().min(0).max(100).optional(),
    variant: name.optional(),
  }),
  z.strictObject({
    kind: z.literal('manual'),
    inventory_id: name.optional(),
    template_id: name.optional(),
    text: z.string().min(1).max(32000),
  }),
  z.strictObject({
    kind: z.literal('template'),
    template_id: name.optional(),
    inventory_id: name.optional(),
    base: name,
    mods: z.array(name).max(30),
  }),
  z.strictObject({ kind: z.literal('empty') }),
])
const gear = z.record(name, piece)
const scenario = z.enum(['baseline', 'mapping', 'boss_sustained', 'boss_burst', 'user_defined'])
const condition = z.strictObject({
  key: name,
  value: z.union([z.number(), z.boolean(), name]),
  source: z.enum(['scenario', 'build_mechanic', 'user', 'unverified']),
  evidence: z.array(name).optional(),
})
const progression = z.strictObject({
  act: id.max(7),
  quests: z.array(id),
  ascendancy_points: z.int().min(0).max(8),
  choices: z.record(name, name).optional(),
})
const tree = z.strictObject({
  action: z.enum(['replace', 'add', 'remove']),
  nodes: z.array(allocation),
  cascade: z.boolean().optional(),
  auto_attribute: attr.optional(),
  weapon_set: id.max(3).optional(),
})
const skills = z.strictObject({ groups: z.array(group).max(50), main: id })
const config = z.strictObject({
  reset: z.boolean().optional(),
  scenario: scenario.optional(),
  conditions: z.array(condition),
})
const downgrade = z.strictObject({ group: id, gem: id, to: id.max(40), disclosed: z.literal(true) })
const change = z
  .strictObject({
    downgrades: z.array(downgrade).max(20).optional(),
    tree: tree.optional(),
    skills: skills.optional(),
    gear: gear.optional(),
    config: config.optional(),
  })
  .refine((v) => Object.keys(v).length > 0)
const ref = { build_id: name, revision: id }
const read = { build_id: name }
const version = { patch: name.optional(), league: name.optional(), progression: progression.optional() }
const job = {
  ...ref,
  evaluations: id.max(defaults.evaluations).optional(),
  time_ms: id.max(defaults.normal_ms).optional(),
  reproducible: z.boolean().optional(),
  objective: z.enum(['CombinedDPS', 'TotalEHP', 'Speed']).optional(),
}
const jobId = { job_id: name }
const source = z.enum(['unique', 'passive', 'skill', 'ascendancy', 'keystone'])
const role = z.enum(['generator', 'consumer', 'trigger', 'frequency', 'related'])
const comparison = z.strictObject({
  label: name,
  unverified_conditions: z.array(name).max(12).optional(),
  kind: z.enum(['unique', 'keystone', 'charge', 'buff', 'trigger', 'weapon', 'skill']),
  with: change.optional(),
  without: change,
  metric: z
    .enum(['CombinedDPS', 'TotalDPS', 'TotalEHP', 'Speed', 'ManaRegenRecovery', 'SpiritUnreserved'])
    .optional(),
})
const hypothesis = z.strictObject({
  hypothesis_id: name,
  interaction: name,
  required_conditions: z.array(name).max(20),
  comparisons: z.array(comparison).min(1).max(12),
})
const seed = z.strictObject({ candidate: change.optional(), hypothesis: hypothesis.optional() })
const count = z.int().min(0).max(100)
const constraints = z.strictObject({
  min_resist: z.number().optional(),
  min_dps: z.number().nonnegative().optional(),
  min_ehp: z.number().nonnegative().optional(),
  mapping_buttons: count.optional(),
  boss_buttons: count.optional(),
  count_movement: z.boolean().optional(),
  boss_only_groups: z.array(id).optional(),
  combo_actions: count.optional(),
  required_uniques: z.array(name).optional(),
  excluded_keystones: z.array(id).optional(),
})
const target = { item: name, kind: z.enum(['unique', 'template']).optional() }
const definition = z.strictObject({
  text: z.string().min(1).max(32000),
  roll_policy: z.enum(['fixed', 'median']).optional(),
})
const money = z.strictObject({ amount: z.number().nonnegative(), currency: name })
const budget = z.union([money, z.strictObject({ unlimited: z.literal(true), currency: name })])
const gear_options = z.record(
  name,
  z
    .array(piece.refine((v) => v.kind !== 'empty'))
    .min(1)
    .max(100),
)
const subprofile = z.enum(['balanced', 'mapper', 'bosser', 'survivability', 'budget_efficiency'])
export const schemas = {
  build_optimize_gear: z.strictObject({
    ...job,
    equipment_budget: money,
    gear_options,
    constraints: constraints.optional(),
  }),
  build_replace_unique: definition.extend({ name }),
  build_unique_history: z.strictObject({ name }),
  build_price_register: z.strictObject({
    ...target,
    amount: z.number().positive(),
    currency: name,
    source: name,
    samples: id,
    registered_at: z.iso.datetime({ offset: true }).optional(),
  }),
  build_exchange_next: z.strictObject({}),
  build_search_mechanics: z.strictObject({
    mechanic: name,
    role: role.optional(),
    sources: z.array(source).optional(),
    limit: id.max(100).optional(),
    offset: z.int().nonnegative().optional(),
  }),
  build_find_synergies: z.strictObject({
    source,
    id: z.union([name, id]),
    mechanic: name.optional(),
    limit: id.max(50).optional(),
  }),
  build_test_hypothesis: z.strictObject({ ...job, hypothesis, candidate: change.optional() }),
  build_generate_start: z.strictObject({
    ...job,
    continue_from: name.optional(),
    profile: z.enum(['one_button', 'eccentric', 'strongest']),
    equipment_budget: budget.optional(),
    gear_options: gear_options.optional(),
    subprofile: subprofile.optional(),
    allow_partial: z.boolean().optional(),
    constraints: constraints.optional(),
    seeds: z.array(seed).max(20).optional(),
    repair_gear: z.array(gear).max(20).optional(),
    rounds: id.max(5).optional(),
    diversity: z
      .strictObject({
        target_concepts: id.max(20),
        max_per_concept: id.max(10),
        min_concept_distance: z.number().min(0).max(1),
      })
      .optional(),
    random: z
      .strictObject({
        seed: z.int().min(0).max(4294967295),
        uniques: z
          .array(z.strictObject({ slot: name, name }))
          .min(1)
          .optional(),
        keystones: z.array(id).min(1).optional(),
        attributes: z
          .array(z.strictObject({ id, attribute: attr }))
          .min(1)
          .optional(),
      })
      .optional(),
  }),
  build_eval_neighbors: z.strictObject({
    ...job,
    mode: z.enum(['frontier', 'path', 'both']),
    targets: z.array(id).min(1).max(500).optional(),
    auto_attribute: attr.optional(),
  }),
  build_eval_uniques: z.strictObject({
    ...job,
    slot: name,
    scope: z.enum(['all', 'filtered']),
    names: z.array(name).min(1).max(500).optional(),
    category: name.optional(),
    roll: z.number().min(0).max(100).optional(),
    variant: name.optional(),
  }),
  build_compare: z.strictObject({ ...job, candidates: z.array(change).min(2).max(100) }),
  build_search_start: z.strictObject({
    ...job,
    seeds: z.array(change).max(20).optional(),
    repair_gear: z.array(gear).max(20).optional(),
    downgrades: z.array(downgrade).max(20).optional(),
    limits: z
      .strictObject({
        min_resist: z.number().optional(),
        min_dps: z.number().optional(),
        min_ehp: z.number().optional(),
        max_price: z.number().optional(),
        max_operations: z.number().optional(),
      })
      .optional(),
  }),
  job_status: z.strictObject(jobId),
  job_cancel: z.strictObject(jobId),
  job_result: z.strictObject({ ...jobId, partial: z.boolean().optional() }),
  build_search: z.strictObject({
    kind: z.enum(['class', 'ascendancy', 'gem', 'unique', 'node', 'quest', 'config', 'slot']),
    query: z.string().max(250),
    limit: id.max(100).optional(),
    offset: z.int().nonnegative().optional(),
  }),
  build_define_unique: definition,
  build_unique_info: z.strictObject({ name, origin: z.enum(['bundled', 'manual']).optional() }),
  build_market_capability: z.strictObject({}),
  build_price_check: z.strictObject({ ...target, currency: name.optional(), league: name.optional() }),
  build_create: z.strictObject({
    ...version,
    class: name,
    ascendancy: name.optional(),
    level: id.max(100),
    gear: gear.optional(),
  }),
  build_import: z.strictObject({ ...version, input: z.string().min(1).max(8000000) }),
  build_set_tree: z.strictObject({ ...ref, ...tree.shape }),
  build_set_skills: z.strictObject({ ...ref, ...skills.shape }),
  build_set_gear: z.strictObject({ ...ref, gear }),
  build_set_config: z.strictObject({ ...ref, ...config.shape }),
  build_apply_candidate: z.strictObject({ ...ref, candidate: change }),
  build_snapshot_create: z.strictObject({ ...ref, name }),
  build_snapshot_list: z.strictObject(read),
  build_snapshot_restore: z.strictObject({ ...ref, snapshot_id: name }),
  build_stats: z.strictObject(read),
  build_audit: z.strictObject(read),
  build_export: z.strictObject({ ...read, format: z.enum(['code', 'xml', 'build']) }),
}
export type Tool = keyof typeof schemas
export type Input<K extends Tool> = z.infer<(typeof schemas)[K]>
export type Change = z.infer<typeof change>
export type Allocation = z.infer<typeof allocation> & { set: number; auto?: boolean }
export type Gear = {
  inventory_id?: string
  template_id?: string
  unique_name?: string
  definition_hash?: string
  definition?: string
  roll_policy?: 'fixed' | 'median'
  grants?: { name: string; level: number | null }[]
  raw: string
  slotOptions?: Record<string, unknown>
  variantIndex?: number
  source: Source
  roll: number | null
  variant?: string
  extra?: Record<string, unknown>
}
export type Group = z.infer<typeof group> & { extra?: Record<string, unknown> }
export type Condition = z.infer<typeof condition>
export type BuildState = {
  class: string
  ascendancy: string | null
  secondary: null
  level: number
  league: string | null
  progression: z.infer<typeof progression> | null
  tree: Allocation[]
  weapon_set: number
  groups: Group[]
  main: number
  gear: Record<string, Gear>
  scenario: z.infer<typeof scenario>
  conditions: Condition[]
  inventory?: { raw: string; extra: Record<string, unknown> }[]
  runeSlots?: unknown
  nodeNotes?: unknown
  customMods?: unknown
  extensions?: Record<string, unknown>
}
export type EngineResult = {
  xml: string
  stats: Record<string, number | null>
  warnings: string[]
  points: number[]
  weaponSets: number
  extra: number
  converted: number
  maxQuests: number
  nodes: Allocation[]
  method: string
  gear: Record<
    string,
    {
      base: string
      name: string
      rarity: string
      active: boolean
      valid: boolean
      variant?: number
      parsed: string[]
      unsupported: string[]
      level?: number
    }
  >
  gemLevels: { source?: string; slot?: string; name: string; level: number; required?: number }[][]
  guide?: {
    passives: { id: string; weapon_set?: number }[]
    skills: { id: string }[]
    inventory_slots: unknown[]
  }
}
export interface Calculator {
  request(q: {
    op: string
    xml: string
    previous?: string
    tree?: Allocation[]
    guide?: boolean
  }): Promise<EngineResult>
}
export type Reference = { build_id: string; revision: number }
export type Envelope = {
  patch: string
  league: string | null
  pob_version: string
  config_scenario: string | null
  gear_assumptions: {
    roll_policy: string
    slots: Record<string, Pick<Gear, 'source' | 'roll' | 'variant' | 'definition' | 'roll_policy'>>
  }
  price: number | null
  price_source: string | null
  prices_as_of: string | null
}
export type Reply = { provenance: Envelope; reference?: Reference } & (
  { ok: true; data: unknown } | { ok: false; error: Fault }
)
