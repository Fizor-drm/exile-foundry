import type { Input } from './contracts.ts'
import { Evaluation, type Trial } from './evaluation.ts'
import { inactive } from './profiles.ts'
import { metrics } from './validation.ts'
export type Hypothesis = Input<'build_test_hypothesis'>['hypothesis']
type Status = 'supported' | 'conditional' | 'unsupported' | 'inconclusive'
function diagnostics(t: Trial) {
  return {
    calculation_scope: t.audit.calculation_scope,
    issues: t.audit.issues,
    disabled_slots: inactive(t.state, t.result),
    unsupported_mechanics: t.audit.unsupported_mechanics,
    warnings: t.audit.warnings,
  }
}
function observed(t: Trial) {
  const d = diagnostics(t)
  const valid = !d.issues.length && !d.disabled_slots.length
  return {
    ...d,
    metrics: valid ? metrics(t.result) : null,
    conditions: t.state.conditions,
    weapon_set: t.state.weapon_set,
    main: t.state.main,
  }
}
export async function evidence(e: Evaluation, h: Hypothesis, base?: Trial) {
  const comparisons: {
    label: string
    kind: string
    metric: string
    with: ReturnType<typeof observed> | null
    without: ReturnType<typeof observed> | null
    partial_delta: number | null
    delta: number | null
    relative: number | null
    contributes: boolean | null
    reasons: string[]
    reason: string | null
    errors: unknown[]
    intervention: Hypothesis['comparisons'][number]
  }[] = []
  const progress = {
    hypothesis_id: h.hypothesis_id,
    required_conditions: h.required_conditions,
    status: 'inconclusive',
    reason: 'comparison_pending_or_budget_exhausted',
    comparisons,
  }
  e.details.pending_evidence = progress
  if (e.task.tool === 'build_test_hypothesis') e.details.evidence = progress
  for (const pair of h.comparisons) {
    const metric = pair.metric ?? 'CombinedDPS'
    const label = pair.label
    const from = e.rejected.length
    const on = base && pair.with ? await e.trial(pair.with, label, false, base.state) : base
    const off = base ? await e.trial(pair.without, label, false, base.state) : undefined
    const a = on && observed(on),
      b = off && observed(off)
    const x = on?.result.stats[metric],
      y = off?.result.stats[metric]
    const reason = !base
      ? 'invalid_candidate'
      : !on || !off
        ? 'comparison_unavailable'
        : !a?.metrics || !b?.metrics
          ? 'confounded_requirements_or_disabled_gear'
          : a.unsupported_mechanics.length || b.unsupported_mechanics.length
            ? 'unsupported_mechanics'
            : x == null || y == null
              ? 'missing_metric'
              : pair.unverified_conditions?.length
                ? 'config_unverified'
                : on.key === off.key
                  ? 'no_intervention'
                  : null
    const delta = reason ? null : x! - y!
    const relative = delta == null || x === 0 ? null : delta / Math.abs(x!)
    const contributes = delta === null ? null : delta > 0 && (relative === null || relative > 0.01)
    comparisons.push({
      label,
      kind: pair.kind,
      metric,
      with: a ?? null,
      without: b ?? null,
      partial_delta:
        (reason === 'unsupported_mechanics' || reason === 'config_unverified') && x != null && y != null
          ? x - y
          : null,
      delta,
      relative,
      contributes,
      reason,
      reasons: [
        ...new Set([
          ...(reason ? [reason] : []),
          ...(pair.unverified_conditions?.length ? ['config_unverified'] : []),
          ...e.rejected.slice(from).map((v) => (v as { code: string }).code),
          ...(a?.unsupported_mechanics.length || b?.unsupported_mechanics.length
            ? ['unsupported_mechanics']
            : []),
        ]),
      ],
      errors: e.rejected.slice(from),
      intervention: pair,
    })
  }
  delete e.details.pending_evidence
  const measured = comparisons.filter((c) => c.contributes !== null)
  const status: Status = !measured.length
    ? 'inconclusive'
    : !measured.some((c) => c.contributes)
      ? 'unsupported'
      : h.required_conditions.length ||
          comparisons.some(
            (c) => !c.contributes || c.intervention.with?.config || c.intervention.without.config,
          )
        ? 'conditional'
        : 'supported'
  return {
    hypothesis_id: h.hypothesis_id,
    interaction: h.interaction,
    status,
    comparisons,
    required_conditions: h.required_conditions,
    non_contributing: comparisons.filter((c) => c.contributes === false).map((c) => c.label),
    scope: 'observed metric only; caller adjudicates interaction',
    threshold: 0.01,
  }
}
export async function testHypothesis(e: Evaluation, args: Input<'build_test_hypothesis'>) {
  e.details.evidence = {
    hypothesis_id: args.hypothesis.hypothesis_id,
    status: 'inconclusive',
    reason: 'comparison_pending_or_budget_exhausted',
    comparisons: [],
    required_conditions: args.hypothesis.required_conditions,
  }
  const base = await e.trial(args.candidate ?? {}, 'candidate', false, e.source)
  e.details.evidence = await evidence(e, args.hypothesis, base)
}
