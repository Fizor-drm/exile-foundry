import { z } from 'zod'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { check, Failure, schemas, type Input } from './contracts.ts'
export const pricePolicy = { minSamples: 3, maxAgeMs: 7 * 86400000 }
export interface UsageProvider {
  lookup(concept: string): { rarity: number; source: string; as_of: string } | null
}
type Entry = Input<'build_price_register'> & { registered_at: string }
const name = z.string().min(1)
const history = z.object({
  next_change_id: z.int().positive(),
  markets: z.array(
    z.object({
      league: name,
      market_pair: z.tuple([name, name]),
      volume_traded: z.record(name, z.int().nonnegative()),
    }),
  ),
})
type Hour = z.infer<typeof history>
type Lookup = Input<'build_price_check'>
const key = (q: Lookup) => JSON.stringify([q.kind ?? 'unique', q.item])
const endpoint = 'https://web.poecdn.com/api/currency-exchange/poe2'
type FetchHour = (
  url: string,
) => Promise<{ status: number; headers: { get(key: string): string | null }; json(): Promise<unknown> }>
export class PriceBook {
  private entries = new Map<string, Entry>()
  private hour?: Hour
  private file?: string
  private policy: typeof pricePolicy
  private busy = false
  constructor(file?: string, policy = pricePolicy) {
    this.file = file
    this.policy = { ...policy }
    if (file && existsSync(file)) {
      const data = JSON.parse(readFileSync(file, 'utf8'))
      for (const row of schemas.build_price_register.array().parse(data.entries)) {
        check(row.registered_at, 'invalid_input', 'Missing price date')
        this.entries.set(key(row), { ...row, registered_at: row.registered_at })
      }
      if (data.hour) this.hour = history.parse(data.hour)
    }
  }
  private save(entries: Map<string, Entry>, hour?: Hour) {
    if (this.file) {
      const tmp = this.file + '.' + randomUUID()
      writeFileSync(tmp, JSON.stringify({ entries: [...entries.values()], hour }))
      renameSync(tmp, this.file)
    }
    this.entries = entries
    this.hour = hour
  }
  register(input: Input<'build_price_register'>) {
    const row = {
      ...schemas.build_price_register.parse(input),
      registered_at: input.registered_at ?? new Date().toISOString(),
    }
    check(Date.parse(row.registered_at) <= Date.now(), 'invalid_input', 'Future price date')
    this.save(new Map(this.entries).set(key(row), row), this.hour)
    return this.snapshot().quote(row)!
  }
  async advance(
    fetchHour: FetchHour = async (url) =>
      fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000) }),
  ) {
    check(!this.busy, 'market_unavailable', 'Exchange request in progress')
    this.busy = true
    try {
      const cursor = this.hour?.next_change_id
      const response = await fetchHour(endpoint + (cursor ? '/' + cursor : ''))
      if (response.status === 429) {
        const raw = response.headers.get('Retry-After')
        const seconds =
          raw && /^\d+$/.test(raw) ? Number(raw) : Math.ceil((Date.parse(raw ?? '') - Date.now()) / 1000)
        const error = new Failure(
          'market_rate_limited',
          'Currency Exchange throttled',
          undefined,
          [],
          'Wait before a new explicit request',
        )
        error.fault.retry_after = Number.isFinite(seconds) ? Math.max(0, seconds) : null
        throw error
      }
      check(
        response.status === 200,
        'market_unavailable',
        'Currency Exchange response ' + response.status,
      )
      const parsed = history.safeParse(await response.json())
      check(parsed.success, 'market_unavailable', 'Invalid exchange history')
      const hour = parsed.data
      const end = hour.next_change_id
      check(
        end % 3600 === 0 &&
          end * 1000 <= Date.now() &&
          (!cursor || end === cursor || end === cursor + 3600),
        'market_unavailable',
        'Invalid history period',
      )
      if (end !== cursor) this.save(this.entries, hour)
      return {
        source: endpoint,
        next_change_id: end,
        at_end: end === cursor,
        markets: this.hour!.markets.length,
      }
    } catch (err) {
      if (err instanceof Failure) throw err
      throw new Failure('market_unavailable', 'Currency Exchange unavailable')
    } finally {
      this.busy = false
    }
  }
  snapshot(now = Date.now()) {
    const { entries, hour, policy } = this
    const as_of = new Date(now).toISOString()
    function quote(q: Lookup) {
      const row = entries.get(key(q))
      if (!row) return null
      const warnings: string[] = []
      const age = now - Date.parse(row.registered_at)
      if (age < 0 || age > policy.maxAgeMs) warnings.push('stale_price')
      if (row.samples < policy.minSamples) warnings.push('price_sample_insufficient')
      const from = row.currency,
        to = q.currency ?? from
      let conversion = null
      if (from !== to) {
        const m = hour?.markets.find(
          (x) => x.league === q.league && x.market_pair.includes(from) && x.market_pair.includes(to),
        )
        if (!hour || !m || !m.volume_traded[from] || !m.volume_traded[to])
          warnings.push('conversion_unavailable')
        else {
          const end = hour.next_change_id * 1000
          conversion = {
            source: endpoint,
            league: m.league,
            start: new Date(end - 3600000).toISOString(),
            end: new Date(end).toISOString(),
            from,
            to,
            volume_from: m.volume_traded[from],
            volume_to: m.volume_traded[to],
            rate: m.volume_traded[to] / m.volume_traded[from],
          }
          if (now - end > policy.maxAgeMs) warnings.push('stale_exchange')
        }
      }
      const value = row.amount * (conversion?.rate ?? 1)
      if (!Number.isFinite(value) || value <= 0) warnings.push('invalid_amount')
      return {
        entry_id: key(q),
        item: row.item,
        kind: row.kind ?? 'unique',
        currency: to,
        price: warnings.length ? null : value,
        source: row.source,
        samples: row.samples,
        quantiles: null,
        registered_at: row.registered_at,
        original_currency: from,
        original_amount: warnings.length ? null : row.amount,
        as_of,
        conversion,
        warnings,
      }
    }
    return { quote, as_of, policy }
  }
}
export type Prices = ReturnType<PriceBook['snapshot']>
