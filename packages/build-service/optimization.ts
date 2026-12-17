import { check, type BuildState, type Input, type Change } from './contracts.ts'
import type { Evaluation, Trial, Row } from './evaluation.ts'
import type { Prices } from './market.ts'
import { inactive } from './profiles.ts'
type Args = Input<'build_generate_start'>
type Budget = NonNullable<Args['equipment_budget']>
type Profile = NonNullable<Args['subprofile']>
// Check the cap with exact decimal inputs and integer exchange volumes, including boundary cases.
function decimal(n: number) {
  const [digits, exp] = n.toString().split('e')
  const power = Number(exp ?? 0) - (digits.split('.')[1]?.length ?? 0)
  return [
    BigInt(digits.replace('.', '')) * 10n ** BigInt(Math.max(0, power)),
    10n ** BigInt(Math.max(0, -power)),
  ]
}
export function cost(state: BuildState, prices: Prices, budget: Budget) {
  const used = new Set<string>(),
    warnings: string[] = []
  let num = 0n,
    den = 1n,
    total = 0,
    missing = 0,
    duplicate = false
  function claim(id: string) {
    if (used.has(id)) {
      duplicate = true
      warnings.push('duplicate_' + id.split(':')[0])
    }
    used.add(id)
  }
  const slots = Object.entries(state.gear).map(([slot, g]) => {
    const name = g.unique_name ?? g.raw.match(/^Rarity: Unique\r?\n([^\r\n]+)/im)?.[1].trim()
    const item = name ?? g.template_id
    const quote = item
      ? prices.quote({
          item,
          kind: name ? 'unique' : 'template',
          currency: budget.currency,
          league: state.league ?? undefined,
        })
      : null
    if (g.inventory_id) claim('inventory:' + g.inventory_id)
    if (quote) claim('price_entry:' + quote.entry_id)
    if (g.source === 'user_provided' && !name && !g.inventory_id)
      claim('unidentified_copy:' + g.raw.replaceAll('\r', ''))
    if (quote?.price == null || (g.source === 'live_listing' && !g.inventory_id)) {
      missing++
      warnings.push(slot + ':' + (quote?.warnings.join(',') || 'unverified_item'))
    } else {
      const [x, y] = decimal(quote.original_amount!)
      const a = x * BigInt(quote.conversion?.volume_to ?? 1),
        b = y * BigInt(quote.conversion?.volume_from ?? 1)
      num = num * b + a * den
      den *= b
      total += quote.price
    }
    return { slot, item: item ?? null, inventory_id: g.inventory_id ?? null, source: g.source, quote }
  })
  if (!slots.length) {
    warnings.push('no_priced_equipment')
    missing++
  }
  if (!Number.isFinite(total)) {
    warnings.push('invalid_total')
    missing++
  }
  const [cap, unit] = decimal('amount' in budget ? budget.amount : 0)
  if (Number.isFinite(Number(num)) && Number.isFinite(Number(den))) total = Number(num) / Number(den)
  const over = 'amount' in budget && num * unit > cap * den
  const status = duplicate
    ? 'duplicate_item'
    : over
      ? 'over_budget'
      : missing
        ? 'price_unknown'
        : 'verified'
  return {
    status,
    missing,
    warnings,
    slots,
    total: missing || duplicate ? null : total,
    currency: budget.currency,
    budget_verified: status === 'verified',
    as_of: prices.as_of,
  }
}
export function floors(base: Trial, a: Args) {
  const c = a.constraints ?? {}
  const min_dps = c.min_dps ?? base.result.stats.CombinedDPS,
    min_ehp = c.min_ehp ?? base.result.stats.TotalEHP
  check(
    min_dps != null && min_ehp != null,
    'indeterminate',
    'Supply explicit floors for unknown baseline metrics',
  )
  return { min_dps, min_ehp, min_resist: c.min_resist ?? 75, allow_partial: a.allow_partial === true }
}
const order = {
  balanced: ['CombinedDPS', 'TotalEHP', 'Speed'],
  mapper: ['MovementSpeedMod', 'AreaOfEffectRadiusMetres', 'Speed', 'CombinedDPS'],
  bosser: ['CombinedDPS', 'Speed', 'TotalEHP'],
  survivability: ['PhysicalMaximumHitTaken', 'LifeRegenRecovery', 'TotalEHP'],
  budget_efficiency: ['dps_per_currency', 'ehp_per_currency', 'CombinedDPS'],
}
type Axes = Record<string, number | null>
function axes(t: Trial, c: ReturnType<typeof cost>, profile: Profile) {
  const s = t.result.stats
  const keys = new Set([...order[profile], ...order.balanced])
  const values: Axes = Object.fromEntries([...keys].map((k) => [k, s[k] ?? null]))
  values.cost = c.total
  if (profile === 'budget_efficiency') {
    values.dps_per_currency = c.total && s.CombinedDPS != null ? s.CombinedDPS / c.total : null
    values.ehp_per_currency = c.total && s.TotalEHP != null ? s.TotalEHP / c.total : null
  }
  return values
}
function compare(x: Axes, y: Axes, priority: string[]) {
  for (const k of [...priority, 'cost']) {
    const a = x[k],
      b = y[k]
    if (a != null && b != null && a !== b) return k === 'cost' ? a - b : b - a
  }
  return 0
}
export function recommendation(
  t: Trial,
  c: ReturnType<typeof cost>,
  profile: Profile,
  objective?: string,
) {
  return {
    axes: axes(t, c, profile),
    priority: objective ? [...new Set([objective, ...order[profile]])] : order[profile],
    scenario: t.state.scenario,
    subprofile: profile,
    basis: 'Pareto front, then ordered PoB2 metrics and lower cost; null axes unavailable',
    efficiency_verified: profile === 'budget_efficiency' ? c.budget_verified : undefined,
  }
}
export function front<T extends { row: Row }>(choices: T[]) {
  const values = (x: T) => (x.row.details.recommendation as ReturnType<typeof recommendation>).axes
  function dominates(x: Axes, y: Axes) {
    const keys = Object.keys(y).filter((k) => y[k] !== null)
    return (
      keys.every((k) => x[k] != null && (k === 'cost' ? x[k] <= y[k]! : x[k] >= y[k]!)) &&
      keys.some((k) => x[k] !== y[k])
    )
  }
  return choices
    .filter((y) => !choices.some((x) => x !== y && dominates(values(x), values(y))))
    .sort((x, y) =>
      compare(
        values(x),
        values(y),
        (x.row.details.recommendation as ReturnType<typeof recommendation>).priority,
      ),
    )
}
export async function greedy(e: Evaluation, base: Trial, a: Args, limits: ReturnType<typeof floors>) {
  const options = Object.entries(a.gear_options ?? {})
  const budget = a.equipment_budget!,
    profile = a.subprofile!
  const visited = new Set([base.key])
  function score(t: Trial) {
    const bill = cost(t.state, e.prices, budget)
    const s = t.result.stats
    const deficit = ['Fire', 'Cold', 'Lightning'].reduce(
      (v, k) => v + Math.max(0, limits.min_resist - (s[k + 'Resist'] ?? -Infinity)),
      0,
    )
    const issues = t.audit.issues.reduce((n, i) => n + (i.missing ?? Infinity), 0)
    return {
      bill,
      values: axes(t, bill, profile),
      penalties: [
        Number(bill.status === 'duplicate_item'),
        Number(bill.status === 'over_budget'),
        bill.missing,
        inactive(t.state, t.result).length,
        issues,
        deficit,
        Number((s.CombinedDPS ?? -Infinity) < limits.min_dps) +
          Number((s.TotalEHP ?? -Infinity) < limits.min_ehp),
      ],
    }
  }
  function better(x: ReturnType<typeof score>, y: ReturnType<typeof score>) {
    for (const [i, v] of x.penalties.entries()) if (v !== y.penalties[i]) return v < y.penalties[i]
    return (
      compare(
        x.values,
        y.values,
        e.task.tool === 'build_optimize_gear' ? [e.objective, ...order.balanced] : order[profile],
      ) < 0
    )
  }
  let current = base,
    best = score(base)
  const alternatives: Change[] = []
  const patches: Change[] = []
  for (let pass = 0; pass < options.length + 1; pass++) {
    const start = current.key
    for (const [slot, pieces] of options) {
      const parent = current
      for (const piece of pieces) {
        if (e.evaluations >= e.budget - 1) {
          e.details.gear_search_limited = true
          if (current !== parent) patches.unshift(current.candidate)
          return patches.concat(alternatives)
        }
        const patch = { ...parent.candidate, gear: { ...parent.candidate.gear, [slot]: piece } }
        const t = await e.trial(patch, { pass, slot })
        if (!t || visited.has(t.key)) continue
        visited.add(t.key)
        const rank = score(t)
        if (t.audit.unsupported_mechanics.length && !limits.allow_partial) {
          e.rejected.push({
            slot,
            code: 'unsupported_mechanics',
            calculation_scope: t.audit.calculation_scope,
            unsupported_mechanics: t.audit.unsupported_mechanics,
          })
          continue
        }
        if (!rank.bill.budget_verified)
          e.rejected.push({ slot, code: rank.bill.status, pricing: rank.bill })
        if (
          (rank.bill.budget_verified && rank.penalties.every((v) => v === 0)) ||
          (rank.bill.status === 'price_unknown' && e.task.tool === 'build_generate_start')
        )
          alternatives.push(t.candidate)
        if (better(rank, best)) {
          current = t
          best = rank
        }
      }
      if (current !== parent) patches.unshift(current.candidate)
    }
    if (start === current.key) break
  }
  return patches.concat(alternatives)
}
