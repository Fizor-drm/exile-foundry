import { defaults } from '../build-service/contracts.ts'
import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
export const root = fileURLToPath(new URL('../../', import.meta.url))
export const lock = JSON.parse(readFileSync(resolve(root, 'engine/version-lock.json'), 'utf8')) as {
  commit: string
  version: string
  luajit_commit: string
}
export function verifyEngine() {
  for (const [dir, hash] of [
    ['pob', lock.commit],
    ['jit', lock.luajit_commit],
  ]) {
    const repo = resolve(root, '.local', dir)
    if (execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== hash)
      throw Error('engine_version_mismatch')
    if (dir === 'pob') execFileSync('git', ['-C', repo, 'diff', '--quiet', 'HEAD', '--'])
  }
}
const digest = (v: string) => createHash('sha256').update(v).digest('hex')
type Message = {
  baseline?: boolean
  op: string
  xml?: string
  previous?: string
  tree?: unknown
  guide?: boolean
}
export class Worker {
  private generation = 0
  rss = 0
  rssLimit: number
  limit: number
  child?: ChildProcessWithoutNullStreams
  count = 0
  starts = 0
  boot_ms = 0
  boot_cpu = 0
  last = ''
  private queue = Promise.resolve()
  private pending?: { resolve: (v: any) => void; reject: (e: Error) => void }
  constructor(
    limit: number = defaults.worker_limit,
    rssLimit = Number(process.env.POB_RSS_LIMIT_BYTES ?? defaults.rss_limit_bytes),
  ) {
    if (!Number.isSafeInteger(rssLimit) || rssLimit <= 0) throw Error('invalid_rss_limit')
    this.rssLimit = rssLimit
    this.limit = limit
  }
  private async boot() {
    const child = spawn(
      resolve(root, '.local/jit/src/luajit.exe'),
      ['../../../engine/bridge/worker.lua'],
      {
        cwd: resolve(root, '.local/pob/src'),
        windowsHide: true,
        env: { ...process.env, Path: resolve(root, '.local/pob/runtime') + ';' + process.env.Path },
      },
    )
    this.child = child
    this.starts++
    this.rss = 0
    this.count = 0
    this.last = ''
    child.stderr.pipe(process.stderr, { end: false })
    const lost = () => {
      if (this.child === child) {
        this.child = undefined
        this.pending?.reject(Error('engine_crashed'))
      }
    }
    child.on('exit', lost).on('error', lost)
    child.stdin.on('error', lost)
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (child !== this.child || !line.startsWith('@@')) return
      try {
        const v = JSON.parse(line.slice(2))
        if (v.error) this.pending?.reject(Error('engine_invalid_input', { cause: v.error }))
        else this.pending?.resolve(v)
      } catch {
        this.pending?.reject(Error('engine_protocol'))
      }
    })
    const ready = await this.receive(60000)
    this.boot_ms = ready.boot
    this.boot_cpu = ready.cpu
    if (!ready.ready) throw Error('engine_protocol')
  }
  private receive(timeout: number) {
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('engine_timeout')), timeout)
      this.pending = {
        resolve: (v) => {
          clearTimeout(timer)
          resolve(v)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      }
    }).finally(() => {
      this.pending = undefined
    })
  }
  private async retire() {
    const p = this.child
    this.child = undefined
    this.last = ''
    if (p && p.exitCode === null && p.signalCode === null) {
      await new Promise<void>((done) => {
        p.once('close', () => done())
        p.kill()
      })
    }
  }
  private enqueue<T>(job: () => Promise<T>) {
    const next = this.queue.then(job)
    this.queue = next.then(
      () => {},
      () => {},
    )
    return next
  }
  abort() {
    this.generation++
    this.pending?.reject(Error('engine_aborted'))
    this.child?.kill()
  }
  stop() {
    return this.enqueue(() => this.retire())
  }
  start() {
    return this.enqueue(async () => {
      try {
        if (!this.child) await this.boot()
      } catch (e) {
        await this.retire()
        throw e
      }
    })
  }
  request(q: Message, timeout: number = defaults.timeout_ms) {
    const generation = this.generation
    return this.enqueue(async () => {
      try {
        if (this.count >= this.limit || this.rss >= this.rssLimit) await this.retire()
        if (generation !== this.generation) throw Error('engine_aborted')
        if (!this.child) await this.boot()
        if (generation !== this.generation) throw Error('engine_aborted')
        const edit = !!(q.tree && q.previous && digest(q.previous) === this.last)
        const request = edit
          ? { op: 'edit', tree: q.tree, baseline: q.baseline }
          : { op: q.op, xml: q.xml, guide: q.guide }
        const reply = this.receive(timeout)
        this.child!.stdin.write(JSON.stringify(request) + '\n')
        const v = await reply
        if (q.op !== 'index') {
          this.count++
          this.rss = v.rss
          this.last = digest(v.xml)
          v.method = edit ? 'in_place' : 'full'
        }
        return v
      } catch (e) {
        await this.retire()
        throw e
      }
    })
  }
}
export class Pool {
  interactive: Worker
  search: Worker
  constructor(limit: number = defaults.worker_limit) {
    verifyEngine()
    this.interactive = new Worker(limit)
    this.search = new Worker(limit)
  }
  async close() {
    await Promise.all([this.interactive.stop(), this.search.stop()])
  }
}
