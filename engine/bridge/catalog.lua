local tree = build.spec.tree
local db = {classes={},gems={},nodes={},uniques={},quests={},config={},slots={}}
for id,c in pairs(tree.classes) do
    local asc = {}
    for i,a in ipairs(c.classes) do
        asc[i]={id=i,name=a.name,root=a.startNodeId,internal=a.internalId}
    end
    table.insert(db.classes,{id=id,name=c.name,root=c.startNodeId,internal=c.integerId,ascendancies=asc})
end
for id,g in pairs(data.gems) do
    local e=g.grantedEffect or {}
    local tags=e.skillTypes or {}
    local names={}
    for name,key in pairs(SkillType) do
        if type(name)=="string" and tags[key] then table.insert(names,name) end
    end
    table.sort(names)
    table.insert(db.gems,{id=id,name=g.name or id,gameId=g.gameId,variantId=g.variantId,skillId=e.id,
        tags=names,description=e.description or "",trigger=not not e.isTrigger,support=not not e.support,meta=not not tags[SkillType.Meta],reservation=not not tags[SkillType.HasReservation]})
end
for id,n in pairs(build.spec.nodes) do
    local links={}
    for _,other in ipairs(n.linked or {}) do table.insert(links,other.id) end
    table.sort(links)
    table.insert(db.nodes,{id=id,name=n.name or "",type=n.type,ascendancy=n.ascendancyName,
        links=links,attribute=not not n.isAttribute,stringId=n.stringId,stats=n.sd})
end
for category,items in pairs(data.uniques) do
    for i,raw in ipairs(items) do
        local variants,ranges={},{}
        local name,base=raw:match("^([^\n]+)\n([^\n]+)")
        for v in raw:gmatch("\nVariant: ([^\n]+)") do table.insert(variants,v) end
        for a,b in raw:gmatch("%((%-?[%d%.]+)%-(%-?[%d%.]+)%)") do table.insert(ranges,{tonumber(a),tonumber(b)}) end
        local level=tonumber(raw:match("Requires:? Level (%d+)"))
        if category~="generated" then
            local ok,item=pcall(function() return new("Item"):Item("Rarity: UNIQUE\n"..raw) end)
            if ok and item.base then level=item.requirements.level or level end
        end
        table.insert(db.uniques,{id=category..":"..i,category=category,name=name or raw:match("[^\n]+"),
            base=base,level=level or require("dkjson").null,variants=variants,ranges=ranges,
            searchable=category~="generated",raw=raw})
    end
end
for i,q in ipairs(data.questRewards) do
    db.quests[i]={id=i,name=q.Info,act=q.Act,points=q.questPoints,options=q.Options,stat=q.Stat,
        key=q.useConfig~=false and "quest"..q.Description..q.Area..q.Info or nil}
end
for _,v in ipairs(require("Modules.ConfigOptions")) do
    if v.var then
        local options={}
        for _,opt in ipairs(v.list or {}) do table.insert(options,opt.val) end
        db.config[v.var]={type=v.type,options=options}
    end
end
for name,slot in pairs(build.itemsTab.slots) do
    if not slot.nodeId then table.insert(db.slots,name) end
end
return db
