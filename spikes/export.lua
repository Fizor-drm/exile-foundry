local exporter = LoadModule("Modules/BuildExportPoE2")
return function(known,text)
    loadBuildFromXML(known,"Phase0")
    local selection = {specIndex=1,skillSetId=1,itemSetId=1}
    local guide = exporter.BuildTable(build,nil,selection)
    local item = new("Item"):Item(text)
    assert(item.base and item.rarity=="RARE" and item.type=="Ring")
    local manual = {base=item.base.name, rarity=item.rarity,mods=#item.explicitModLines}
    newBuild()
    local s = build.spec
    s:SelectClass(3)
    s:SelectAscendClass(1)
    build.characterLevelAutoMode=false
    build.characterLevel=85
    local before = build.itemsTab:GetWeaponSetCount()
    s:AllocNode(s.nodes[50042])
    build.buildFlag=true
    runCallback("OnFrame")
    local after = build.itemsTab:GetWeaponSetCount()
    assert(before==2 and after==3)
    local target
    for id,n in pairs(s.nodes) do
        if n.path and #n.path==1 and not n.ascendancyName and n.stringId and n.type=="Normal" and (not target or id<target.id) then target=n end
    end
    s.allocMode=3
    s:AllocNode(assert(target))
    assert(target.allocMode==3)
    build.buildFlag=true
    runCallback("OnFrame")
    return {guide=guide,manual=manual,before=before,after=after,points={s:CountAllocNodes()},
        third=exporter.BuildTable(build,{name="Phase0-set3-probe"},selection)}
end

