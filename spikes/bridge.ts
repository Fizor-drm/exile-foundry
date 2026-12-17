import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {resolve} from 'node:path'
import {writeFileSync,readFileSync} from 'node:fs'
import assert from 'node:assert/strict'

export const lock = JSON.parse(readFileSync('engine/version-lock.json','utf8'))
assert.equal(execFileSync('git',['-C','.local/pob','rev-parse','HEAD'],{encoding:'utf8'}).trim(),lock.commit)
export const provenance = {patch:'1.0',league:null,pob_version:lock.commit,config_scenario:'baseline',gear_assumptions:'template'}
export function record(file:string,data:object) {
  writeFileSync('spikes/results/'+file+'.json',JSON.stringify({...provenance,...data},null,2)+'\n')
}
export async function start() {
  const t = performance.now()
  const child = spawn(resolve('.local/jit/src/luajit.exe'),['../../../spikes/worker.lua'],{
    cwd:'.local/pob/src',windowsHide:true,env:{...process.env,Path:resolve('.local/pob/runtime')+';'+process.env.Path}
  })
  child.stderr.pipe(process.stderr,{end:false})
  let pending: undefined | {ok:(v:any)=>void,fail:(e:Error)=>void}
  function receive(ms:number) {
    assert(!pending,'one request per worker')
    return new Promise<any>((resolve,reject)=>{
      const timer = setTimeout(()=>{ pending=undefined; child.kill(); reject(Error('engine_timeout')) },ms)
      pending = {ok:v=>{clearTimeout(timer);resolve(v)},fail:e=>{clearTimeout(timer);reject(e)}}
    })
  }
  child.on('exit',()=>pending?.fail(Error('engine_crashed')))
  child.on('error',e=>pending?.fail(e))
  createInterface({input:child.stdout}).on('line',line=>{
    if(!line.startsWith('@@')) return
    const data = JSON.parse(line.slice(2))
    if(data.error) pending?.fail(Error(data.error))
    else pending?.ok(data)
    pending=undefined
  })
  assert((await receive(60000)).ready)
  return {child,startup_ms:performance.now()-t,call(q:object,ms=15000){
    if(child.exitCode!==null || child.killed) throw Error('engine_crashed')
    const response=receive(ms)
    child.stdin.write(JSON.stringify(q)+'\n')
    return response
  }}
}
