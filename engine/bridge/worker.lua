-- PoB uses SimpleGraphic directives on two entry points. Strip only in memory.
package.path="../runtime/lua/?.lua;../runtime/lua/?/init.lua;"..package.path
package.cpath="../runtime/?.dll;"..package.cpath
local native=loadfile
function loadfile(path,...)
    if path~="HeadlessWrapper.lua" and path~="Launch.lua" then return native(path,...) end
    local f=assert(io.open(path))
    local src=f:read("*a")
    f:close()
    return loadstring((src:gsub("^#@[^\n]*","")), "@"..path)
end
function dofile(path) return assert(loadfile(path))() end
local proc=dofile("../../../engine/bridge/process.lua")
local now=proc.now
local boot=now()
dofile("HeadlessWrapper.lua")
assert(build)
local json=require("dkjson")
local exporter=LoadModule("Modules/BuildExportPoE2")
local function applyTree(tree,baseline)
    local s=build.spec
    local ids,modes={},{}
    for _,v in ipairs(tree) do
        table.insert(ids,v.id)
        modes[v.id]=v.set
    end
    local same=not baseline
    for id,n in pairs(s.allocNodes) do
        if (n.allocMode or 0)~=modes[id] then same=false end
    end
    for _,id in ipairs(ids) do if not s.allocNodes[id] then same=false end end
    if not same then s:ImportFromNodeList(nil,s.curClassId,s.curAscendClassId,0,ids,modes,{}, {}) end
    for _,v in ipairs(tree) do
        if v.attribute and (not same or s.nodes[v.id].dn~=v.attribute) then
            s:SwitchAttributeNode(v.id,s:GetAttributeIndexForNodeId(v.id,v.attribute))
            s:ReplaceNode(s.nodes[v.id],assert(s.hashOverrides[v.id],"invalid_node_override"))
            s.tree:ProcessStats(s.nodes[v.id])
        end
    end
    local mark=now()
    build.buildFlag=true
    runCallback("OnFrame")
    return mark
end

local function calculate(q)
    if q.op=="index" then return dofile("../../../engine/bridge/catalog.lua") end
    local t,c=now(),proc.cpu()
    local mark=t
    if q.op=="edit" then mark=applyTree(q.tree,q.baseline)
    else
        loadBuildFromXML(q.xml,"Build Generator")
        assert(not __mainObject__.promptMsg,"invalid_build")
    end
    local calculated=now()
    local s,o=build.spec,build.calcsTab.mainOutput
    local r={xml=assert(build:SaveDB("code")),warnings=build.controls.warnings.lines,stats={},
        points={s:CountAllocNodes()},weaponSets=build.calcsTab.mainEnv.modDB:Flag(nil,"AdditionalWeaponSet") and 3 or 2,
        extra=o.ExtraPoints or 0,converted=o.PassivePointsToWeaponSetPoints or 0,
        maxQuests=build.maxWeaponSets,gear={},gemLevels={},nodes={}}
    for key in ("TotalDPS CombinedDPS TotalEHP Life Mana Armour Evasion EvadeChance PhysicalDamageReduction LifePerSecondCost RageCost ESPerSecondCost EnergyShield Spirit SpiritUnreserved SpiritReserved FireResist ColdResist LightningResist ChaosResist Str Dex Int Speed MovementSpeedMod AreaOfEffectRadiusMetres LifeRegenRecovery PhysicalMaximumHitTaken ManaRegenRecovery ManaPerSecondCost"):gmatch("%S+") do
        local v=o[key]
        r.stats[key]=type(v)=="number" and math.abs(v)<math.huge and v or json.null
    end
    for _,a in ipairs({"Str","Dex","Int"}) do
        r.stats["Req"..a]=o["Req"..a] or tonumber(o["Req"..a.."String"]) or json.null
    end
    for id,n in pairs(s.allocNodes) do
        table.insert(r.nodes,{id=id,set=n.allocMode or 0,attribute=n.isAttribute and n.dn or nil})
    end
    local tab=build.itemsTab
    local active={}
    for _,item in pairs(build.calcsTab.mainEnv.player.itemList) do active[item]=true end
    for name,slot in pairs(tab.slots) do
        local item=tab.items[slot.selItemId]
        if item then
            local unknown,parsed={},{}
            for _,lines in ipairs({item.implicitModLines or {},item.explicitModLines or {},item.enchantModLines or {},item.runeModLines or {}}) do
                for _,line in ipairs(lines) do
                    if item:CheckModLineVariant(line) then
                        table.insert(line.extra and unknown or parsed,line.line)
                    end
                end
            end
            r.gear[name]={active=not not active[item],parsed=parsed,unsupported=unknown,variant=item.variant,name=item.name,rarity=item.rarity,level=item.requirements.level,
                valid=not not (item.base and tab:IsItemValidForSlot(item,name)),base=item.base and item.base.name}
        end
    end
    for i,group in ipairs(build.skillsTab.socketGroupList) do
        local gems={}
        for j,g in ipairs(group.gemList) do
            local e=g.gemData and g.gemData.grantedEffect
            local level=e and e.levels and e.levels[g.level]
            gems[j]={source=group.source,slot=group.slot,name=g.gemData and g.gemData.name,level=g.level,required=g.fromItem and 0 or (level and level.levelRequirement)}
        end
        r.gemLevels[i]=gems
    end
    if q.guide then
        r.guide=exporter.BuildTable(build,nil,{specIndex=build.treeTab.activeSpec,
            itemSetId=tab.activeItemSetId,skillSetId=build.skillsTab.activeSkillSetId})
    end
    r.rss=proc.rss()
    r.profile={tree=mark-t,engine=calculated-mark,output=now()-calculated,cpu=proc.cpu()-c}
    return r
end
local function send(v)
    io.write("@@",json.encode(v),"\n")
    io.flush()
end
send({ready=true,boot=now()-boot,cpu=proc.cpu()})
for line in io.lines() do
    local ok,r=xpcall(function() return calculate(assert(json.decode(line))) end,debug.traceback)
    send(ok and r or {error=r})
end
