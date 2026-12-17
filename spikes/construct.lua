local function equip(raw)
    local item = new("Item"):Item(raw)
    assert(item.base,raw)
    assert(item.requirements.level <= build.characterLevel)
    build.itemsTab:AddItem(item)
    local slot = assert(build.itemsTab:GetEquippedSlotForItem(item),raw)
    return slot.slotName
end

return function(q)
    newBuild()
    local h = q.h
    local s = build.spec
    build.characterLevelAutoMode = false
    build.characterLevel = 85
    s:SelectClass(7)
    s:SelectAscendClass(1)
    assert(s.curAscendClassName==h.ascendancy and h.keystone==false)
    s.attributeIndex=3
    local node = assert(s.nodes[h.target],"unknown_node_id")
    assert(node.path and #node.path>0,"tree_disconnected")
    s:AllocNode(node)
    assert(node.alloc)
    for id,v in pairs(s.hashOverrides) do
        s:ReplaceNode(s.nodes[id],v)
        s.tree:ProcessStats(s.nodes[id])
    end
    for _,skill in ipairs({{h.skill,h.level},{"Archmage",14},{"Arctic Armour",8}}) do
        build.skillsTab:PasteSocketGroup(skill[1].." "..skill[2].."/0  1")
        local list = build.skillsTab.socketGroupList
        local gem = assert(list[#list].gemList[1])
        assert(gem.gemData and gem.gemData.name==skill[1] and gem.level==skill[2],"unknown_gem "..skill[1])
    end
    build.mainSocketGroup=1
    assert(main.defaultItemAffixQuality==0.5)
    if q.core then
        local raw
        for _,v in ipairs(data.uniques.ring) do
            if v:match("^[^\n]+")==h.unique then raw=v end
        end
        assert(raw,"unknown_unique")
        assert(equip("Rarity: UNIQUE\n"..raw)=="Ring 1")
    end
    for _,piece in ipairs(q.gear) do
        assert(equip("Rarity: RARE\nPhase Ward\n"..piece.base.."\n"..table.concat(piece.mods,"\n"))==piece.slot)
    end
    build.buildFlag=true
    runCallback("OnFrame")
    return build:SaveDB("code")
end
