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
dofile("HeadlessWrapper.lua")
assert(build)
local json=require("dkjson")
local exporter=LoadModule("Modules/BuildExportPoE2")
local function applyTree(tree)
    local s=build.spec
    local ids,modes={},{}
    for _,v in ipairs(tree) do
        table.insert(ids,v.id)
        modes[v.id]=v.set
    end
    s:ImportFromNodeList(nil,s.curClassId,s.curAscendClassId,0,ids,modes,{}, {})
    for _,v in ipairs(tree) do
        if v.attribute then
            s:SwitchAttributeNode(v.id,s:GetAttributeIndexForNodeId(v.id,v.attribute))
            s:ReplaceNode(s.nodes[v.id],assert(s.hashOverrides[v.id],"invalid_node_override"))
            s.tree:ProcessStats(s.nodes[v.id])
        end
    end
    build.buildFlag=true
    runCallback("OnFrame")
end

local function calculate(q)
    if q.op=="index" then return dofile("../../../engine/bridge/catalog.lua") end
    if q.op=="edit" then applyTree(q.tree)
    else
        loadBuildFromXML(q.xml,"Build Generator")
        assert(not __mainObject__.promptMsg,"invalid_build")
    end
    local s,o=build.spec,build.calcsTab.mainOutput
    local r={xml=assert(build:SaveDB("code")),warnings=build.controls.warnings.lines,stats={},
        points={s:CountAllocNodes()},weaponSets=build.calcsTab.mainEnv.modDB:Flag(nil,"AdditionalWeaponSet") and 3 or 2,
        extra=o.ExtraPoints or 0,converted=o.PassivePointsToWeaponSetPoints or 0,
        maxQuests=build.maxWeaponSets,gear={},gemLevels={},nodes={}}
    for key in ("TotalDPS CombinedDPS TotalEHP Life Mana EnergyShield Spirit SpiritUnreserved SpiritReserved FireResist ColdResist LightningResist ChaosResist Str Dex Int Speed MovementSpeedMod PhysicalMaximumHitTaken ManaRegenRecovery ManaPerSecondCost"):gmatch("%S+") do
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
    for name,slot in pairs(tab.slots) do
        local item=tab.items[slot.selItemId]
        if item then
            local unknown={}
            for _,line in ipairs(item.explicitModLines or {}) do
                if line.extra and item:CheckModLineVariant(line) then table.insert(unknown,line.line) end
            end
            r.gear[name]={unsupported=unknown,variant=item.variant,name=item.name,rarity=item.rarity,level=item.requirements.level,
                valid=not not (item.base and tab:IsItemValidForSlot(item,name)),base=item.base and item.base.name}
        end
    end
    for i,group in ipairs(build.skillsTab.socketGroupList) do
        local gems={}
        for j,g in ipairs(group.gemList) do
            local e=g.gemData and g.gemData.grantedEffect
            local level=e and e.levels and e.levels[g.level]
            gems[j]={name=g.gemData and g.gemData.name,level=g.level,required=level and level.levelRequirement}
        end
        r.gemLevels[i]=gems
    end
    if q.guide then
        r.guide=exporter.BuildTable(build,nil,{specIndex=build.treeTab.activeSpec,
            itemSetId=tab.activeItemSetId,skillSetId=build.skillsTab.activeSkillSetId})
    end
    return r
end
local function send(v)
    io.write("@@",json.encode(v),"\n")
    io.flush()
end
send({ready=true})
for line in io.lines() do
    local ok,r=xpcall(function() return calculate(assert(json.decode(line))) end,debug.traceback)
    send(ok and r or {error=r})
end
