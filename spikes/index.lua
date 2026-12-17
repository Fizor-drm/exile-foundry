local s = build.spec
local index = {classes={},gems={},nodes={},uniques={},secondary=s.tree.alternate_ascendancies or require("dkjson").null}
for id,c in pairs(s.tree.classes) do
    local a = {}
    for i,v in ipairs(c.ascendancies) do a[i]=v.name end
    table.insert(index.classes,{id=id,name=c.name,ascendancies=a})
end
for id,g in pairs(data.gems) do table.insert(index.gems,{id=id,name=g.name}) end
for id,n in pairs(s.nodes) do
    local links = {}
    for _,v in ipairs(n.linked or {}) do table.insert(links,v.id) end
    table.insert(index.nodes,{id=id,name=n.name,links=links,attribute=not not n.isAttribute})
end
for kind,items in pairs(data.uniques) do
    local rows = {}
    for i,raw in ipairs(items) do
        local variants,ranges = {},{}
        for v in raw:gmatch("\nVariant: ([^\n]+)") do table.insert(variants,v) end
        for v in raw:gmatch("%([%-%.%d]+%-[%-%.%d]+%)") do table.insert(ranges,v) end
        rows[i]={name=raw:match("[^\n]+"),variants=variants,ranges=ranges,raw=raw}
    end
    index.uniques[kind]=rows
end
return index
