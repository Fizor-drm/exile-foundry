import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {record,start} from './bridge.ts'

const w=await start()
try {
  const text=readFileSync('spikes/fixtures/item.txt','utf8')
  const {guide,third,...probe}=await w.call({op:'export',text})
  assert.equal(probe.manual.mods,2)
  const omissions=['rare_item_modifiers','combat_config','calculated_stats','character_level',
    'attribute_overrides','gem_level_quality_structured','main_skill_selection']
  const unsupported=['meta_gems','unique_rolls_and_variants','rare_item_modifiers','combat_config',
    'calculated_stats','weapon_set_3','attribute_overrides','gem_level_quality_structured']
  function save(name:string,build:any){
    writeFileSync('spikes/results/'+name+'.build',JSON.stringify(build,null,2)+'\n')
  }
  const invalid=(p:any)=>p.weapon_set!=null && (!Number.isInteger(p.weapon_set)||p.weapon_set<0||p.weapon_set>2)
  assert(!guide.passives.some(invalid))
  assert(guide.skills.length && guide.inventory_slots.length)
  save('known',guide)
  const rejected=third.passives.filter(invalid)
  assert.equal(rejected.length,1)
  assert.equal(rejected[0].weapon_set,3)
  save('set3-experimental',third)
  save('set3-filtered',{...third,name:'Phase0-filtered',passives:third.passives.filter((p:any)=>!invalid(p))})
  record('compatibility',{...probe,export_format:'build',lossy:true,omitted_features:omissions,
    unsupported,compatibility_warnings:['game_acceptance_unverified'],
    filtered:{omitted_features:['weapon_set_3'],rejected,compatibility_warnings:['incomplete_tree']},
    market:{price_estimates:false,live_listings:false,currency_exchange:true,manual_item_import:true},
    price:null,price_check:'market_unavailable'})
} finally {w.child.kill()}
