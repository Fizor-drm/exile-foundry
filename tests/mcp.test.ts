import test from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { schemas } from '../packages/build-service/contracts.ts'
import { lock } from '../packages/engine-adapter/pool.ts'

test('stdio MCP — discovery, creation, read, structured error and shutdown', async () => {
  const client = new Client({ name: 'local-regression', version: '1' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['packages/mcp/server.ts'],
  })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map((t) => t.name).sort(), Object.keys(schemas).sort())
    for (const t of tools) assert.equal(t.inputSchema.type, 'object')
    const invoke = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args })
      const reply = result.structuredContent as any
      assert.equal(reply.provenance.pob_version, lock.commit)
      assert.equal(result.isError, !reply.ok)
      return reply
    }
    const v = await invoke('build_create', { class: 'Ranger', level: 70 })
    assert(v.ok)
    const read = await invoke('build_stats', { build_id: v.reference.build_id })
    assert.equal(read.reference.revision, 1)
    assert.equal(
      (await invoke('build_price_check', { item: 'Snakepit' })).error.code,
      'market_unavailable',
    )
    assert.equal(
      (await invoke('build_set_tree', { ...v.reference, nodes: [] })).error.code,
      'invalid_input',
    )
  } finally {
    await client.close()
  }
})
