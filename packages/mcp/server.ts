import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js'
import { resolve } from 'node:path'
import { z } from 'zod'
import { Pool, root, lock } from '../engine-adapter/pool.ts'
import { catalog } from '../data-index/index.ts'
import { PriceBook } from '../build-service/market.ts'
import { Service } from '../build-service/service.ts'
import { market, schemas, type Tool as Name } from '../build-service/contracts.ts'
const descriptions: Record<Name, string> = {
  build_search_mechanics:
    'Find static PoB2 text and tags by mechanic (e.g. frenzy_charge), role and source. No performance inference.',
  build_find_synergies:
    'Trace resource generation, spending, triggers and frequency from a catalog source and ID.',
  build_test_hypothesis:
    'Start paired PoB trials relative to a candidate. Read evidence via job_result. Conditions remain hypothetical.',
  build_optimize_gear:
    'Greedy slot search over gear_options with a finite equipment_budget. Price every equipped slot via the local book.',
  build_generate_start:
    'Start bounded one_button, eccentric or strongest (requires equipment_budget and subprofile) generation from optional declared seeds. Read with job_result, apply explicitly.',
  build_eval_neighbors:
    'Start frontier or shortest notable/keystone path deltas. Fetch with job_result.',
  build_eval_uniques:
    'Start full slot or filtered unique trials, ranked by objective. Fetch with job_result.',
  build_compare: 'Start Pareto comparison of candidate patches on this revision. Fetch with job_result.',
  build_search_start:
    'Start bounded search from fixed seed patches. Optional explicit downgrades use 1-based group and gem indices.',
  job_status: 'Inspect running job and budget counters.',
  job_result: 'Read results or request partial results while running.',
  job_cancel: 'Discard the running job and interrupt its search worker.',
  build_search: 'Search pinned PoB2 by name or ID. Empty query lists a page.',
  build_price_register:
    'Register or overwrite a local quote by unique name or template ID. Include source, sample count and original observation timestamp.',
  build_exchange_next:
    'Explicitly fetch one official PoE2 Currency Exchange history page, starting at the first hour. No automatic retries.',
  build_replace_unique: 'Replace an existing named manual definition and retain history.',
  build_unique_history: 'Read timestamped manual definition replacements.',
  build_define_unique:
    'Save English unique item text for reuse by name. Fixed values are literal, median is a supplied assumption. Bundled definitions take precedence unless origin is manual.',
  build_unique_info:
    'Look up a unique by exact name or category:id. Generated items cannot be equipped by template.',
  build_market_capability: 'Documented market capabilities. Currency history is not equipment pricing.',
  build_price_check: 'Check equipment price availability. Unknown prices stay null.',
  build_create:
    'Create a levelled build. Quest IDs from build_search; progression omitted uses unverified PoB defaults. Act 7 means endgame.',
  build_import: 'Import a single PoB2 1.0 loadout as XML or base64url PoB code.',
  build_set_tree:
    'Replace with connected nodes, add via shortest paths, or remove. Set 0 is common. Cascade must be explicit.',
  build_set_skills:
    'Replace all groups. Main is 1-based. Gem name or catalog ID. Specify levels explicitly. For item skills set granted_by to the slot.',
  build_set_gear:
    'Patch named slots (passive rare jewels use Jewel <node ID>) with unique (roll percentile 0–100), manual rare or unique text, template or explicit empty.',
  build_set_config:
    'Patch PoB conditions with evidence. Boss profiles set Pinnacle. No speculative buffs.',
  build_apply_candidate: 'Atomically apply a candidate patch against its source build_id and revision.',
  build_snapshot_create: 'Save this revision in memory.',
  build_snapshot_list: 'List saved snapshots for this build.',
  build_snapshot_restore: 'Restore a snapshot as a new revision.',
  build_stats: 'Recalculate the current build and return state and separated metrics.',
  build_audit: 'Check requirements, points, resistances, Spirit and warnings.',
  build_export: 'Export XML, PoB code or a lossy Build Planner guide with XML and warnings.',
}
const pool = new Pool()
const server = new Server(
  { name: 'poe2-build-generator', version: '0.1.0' },
  { capabilities: { tools: {} } },
)
async function close() {
  await pool.close()
}
server.onclose = close
process.stdin.once('end', () => server.close())
process.once('SIGINT', () => server.close())
process.once('SIGTERM', () => server.close())
try {
  await pool.interactive.start()
  const index = await catalog(resolve(root, '.local'), lock.commit, () =>
    pool.interactive.request({ op: 'index' }, 60000),
  )
  index.manual.load(resolve(root, '.local/manual-uniques.json'), index)
  const service = new Service(
    index,
    pool.interactive,
    market,
    pool.search,
    new PriceBook(resolve(root, '.local/price-book.json')),
  )
  server.onclose = () => {
    service.shutdown()
    void close()
  }
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: Object.entries(schemas).map(([name, s]) => ({
      name,
      description: descriptions[name as Name],
      inputSchema: z.toJSONSchema(s, { target: 'draft-7' }) as Tool['inputSchema'],
    })),
  }))
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const reply = await service.call(params.name, params.arguments ?? {})
    return {
      isError: !reply.ok,
      content: [{ type: 'text', text: JSON.stringify(reply) }],
      structuredContent: { ...reply },
    }
  })
  await server.connect(new StdioServerTransport())
} catch (e) {
  await close()
  throw e
}
