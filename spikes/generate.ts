import {start,record} from './bridge.ts'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'

const hypotheses=JSON.parse(readFileSync('spikes/fixtures/hypotheses.json','utf8'))
const resist=['Fire','Cold','Lightning']
const mods=resist.map(e=>'+32% to '+e+' Resistance')
const repairs=[
  {base:'Tattered Robe',slot:'Body Armour',mods:['+40 to Spirit',...mods]},
  {base:'Twig Circlet',slot:'Helmet',mods:['+30 to Intelligence',...mods.slice(0,2)]},
  {base:'Rope Cuffs',slot:'Gloves',mods:['+30 to Intelligence',...mods.slice(1)]},
  {base:'Silk Slippers',slot:'Boots',mods:['+30 to Intelligence',mods[0],mods[2]]},
  {base:'Rawhide Belt',slot:'Belt',mods}
]
function deficits(v:any) {
  const missing:Record<string,number>={}
  function need(k:string,expected:number,actual:number) {
    assert(Number.isFinite(expected)&&Number.isFinite(actual),k)
    if(actual<expected) missing[k]=expected-actual
  }
  for(const a of ['Str','Dex','Int']) need(a,v['Req'+a],v[a])
  need('Spirit',0,v.SpiritUnreserved)
  for(const e of resist) need(e,75,v[e+'Resist'])
  return missing
}
function valid(v:any){
  return !Object.keys(deficits(v)).length && v.warnings.length===0 &&
    v.points[0]<=5 && v.points.slice(1).every((x:number)=>x===0) &&
    v.TotalDPS>0 && v.TotalEHP>0
}
const budget=500
const w=await start()
const t=performance.now()
let evaluations=0,visits=0,truncated=false
const evidence:any[]=[],candidates:any[]=[]
async function evaluate(request:any){
  const v=await w.call(request)
  assert.equal(v.passes,request.op==='construct'?2:1)
  evaluations+=v.passes
  assert(evaluations<=budget)
  return v
}
try {
  for(const h of hypotheses){
    // Reserve the worst case before starting this hypothesis, including both controls.
    if(evaluations+2*(repairs.length+1)+1+3>budget){truncated=true;break}
    const trace:any[]=[],gear:typeof repairs=[]
    const proof:any={hypothesis_id:h.id,status:'inconclusive',comparisons:[],
      required_conditions:['baseline','Archmage 14','Arctic Armour 8','Ring 1',h.ascendancy],trace}
    evidence.push(proof)
    let candidate
    while(true){
      visits++
      candidate=await evaluate({op:'construct',h,core:true,gear})
      const missing=deficits(candidate)
      trace.push({pieces:gear.length,missing,warnings:candidate.warnings})
      if(!Object.keys(missing).length || gear.length===repairs.length) break
      // Fixed priority. Each extra piece is only tried while a deficit remains.
      gear.push(repairs[gear.length])
    }
    if(!valid(candidate)){
      proof.reason='constraints_unsatisfiable'
      continue
    }
    const withCore=await evaluate({op:'load',xml:candidate.xml,final:true})
    assert(valid(withCore))
    const control=await evaluate({op:'construct',h,core:false,gear})
    const without=await evaluate({op:'load',xml:control.xml,final:true})
    proof.comparisons.push({withCore,without,control_missing:deficits(without)})
    if(!valid(without)){proof.reason='invalid_control';continue}
    const increased=withCore.TotalDPS>without.TotalDPS
    proof.status=increased?'supported':'unsupported'
    proof.reason=increased?'hit_dps_increased':'no_hit_dps_gain'
    if(increased){
      writeFileSync('spikes/results/'+h.id+'.xml',candidate.xml.replace(/^[ \t]+$/gm,''))
      candidates.push({id:h.id,stats:withCore})
    }
  }
  const result={optimality:'best_of_evaluated',method:'fixed repair sequence + paired XML reload',
    budget,evaluations,visits,truncated,reason:truncated?'evaluation_budget':null,
    elapsed_ms:performance.now()-t,startup_ms:w.startup_ms,roll_percentile:50,price:null,
    market:'market_unavailable',repairs,evidence,candidates}
  record('generation',result)
  console.log(result.evaluations,result.elapsed_ms,evidence.map(v=>[v.hypothesis_id,v.status,v.trace.at(-1),v.comparisons[0]?.withCore.TotalDPS,v.comparisons[0]?.without.TotalDPS]))
  assert(candidates.length>=2)
} finally {w.child.kill()}
