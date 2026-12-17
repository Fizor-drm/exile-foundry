import {start,record} from './bridge.ts'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync} from 'node:fs'
import {cpus} from 'node:os'

function memory(...workers:Awaited<ReturnType<typeof start>>[]) {
  const ids=workers.map(w=>w.child.pid).join(',')
  return JSON.parse(execFileSync('powershell.exe',['-NoProfile','-Command',
    'Get-Process -Id '+ids+' | Select-Object Id,WorkingSet64,PeakWorkingSet64,PrivateMemorySize64 | ConvertTo-Json'],{encoding:'utf8'}))
}
function summary(samples:number[]) {
  const sorted=samples.toSorted((a,b)=>a-b)
  return {median:(sorted[49]+sorted[50])/2,p95:sorted[94],samples}
}
const workers:Awaited<ReturnType<typeof start>>[]=[]
async function launch(){
  const w=await start()
  workers.push(w)
  return w
}
try {
  const w=await launch()
  const load={op:'load'}
  const initial=memory(w)
  const base=await w.call(load)
  const desktop=JSON.parse(readFileSync('spikes/fixtures/desktop.json','utf8'))
  const errors:Record<string,number>={}
  for(const [key,expected] of Object.entries<number>(desktop)){
    assert(Number.isFinite(base[key]))
    const error=Math.abs(base[key]-expected)
    errors[key]=expected===0?error:error/Math.abs(expected)
    assert(errors[key]<=(['TotalDPS','CombinedDPS','TotalEHP','Life'].includes(key)&&expected!==0?.01:0),key)
  }
  const {xml,...changed}=await w.call({op:'edit',add:true,save:true})
  assert.notEqual(changed.Str,base.Str)
  const states=[changed,base]
  const full=[],edit=[]
  for(let i=0;i<100;i++){
    const t=performance.now()
    const value=await w.call(i%2?load:{op:'load',xml})
    full.push(performance.now()-t)
    assert.deepEqual(value,states[i%2])
  }
  const afterFull=memory(w)
  for(let i=0;i<100;i++){
    const t=performance.now()
    const value=await w.call({op:'edit',add:i%2===0})
    edit.push(performance.now()-t)
    assert.deepEqual(value,states[i%2])
  }
  const afterEdit=memory(w)
  const index=await w.call({op:'index'},60000)
  writeFileSync('.local/index.json',JSON.stringify(index))
  const categories=Object.fromEntries(Object.entries<any[]>(index.uniques).map(([k,v])=>[k,v.length]))
  const rows=Object.values<any[]>(index.uniques).flat()
  record('catalog',{classes:index.classes,secondary:index.secondary,gems:index.gems.length,nodes:index.nodes.length,
    directed_links:index.nodes.reduce((n:number,v:any)=>n+v.links.length,0),
    attributes:index.nodes.filter((v:any)=>v.attribute).length,categories,total:rows.length,
    variant_rows:rows.filter(r=>r.variants.length).length,range_rows:rows.filter(r=>r.ranges.length).length,
    generated:index.uniques.generated.map((v:any)=>v.name),sample:index.uniques.ring.find((r:any)=>r.name==='Blackflame')})
  w.child.kill()
  const [a,b]=await Promise.all([launch(),launch()])
  const t=performance.now()
  const pair=await Promise.all([a.call(load),b.call(load)])
  const parallel_ms=performance.now()-t
  pair.forEach(v=>assert.deepEqual(v,base))
  const parallel=memory(a,b)
  const crash=a.call(load)
  a.child.kill()
  await assert.rejects(crash,/engine_crashed/)
  await assert.rejects(b.call(load,1),/engine_timeout/)
  const recovered=await launch()
  assert.deepEqual(await recovered.call(load),base)
  const result={cpu:cpus()[0].model,node:process.version,startup_ms:workers.map(w=>w.startup_ms),
    initial,afterFull,afterEdit,parallel,parallel_ms,desktop,errors,base,changed,full_ms:summary(full),edit_ms:summary(edit),
    exact_matches:100,parallel_equal:true,crash_timeout_restart:true}
  record('bench',result)
  console.log({...result,full_ms:{...result.full_ms,samples:null},edit_ms:{...result.edit_ms,samples:null}})
} finally { workers.forEach(w=>w.child.kill()) }
