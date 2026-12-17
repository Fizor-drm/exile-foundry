package.path = "../runtime/lua/?.lua;../runtime/lua/?/init.lua;"..package.path
package.cpath = "../runtime/?.dll;"..package.cpath
local native = loadfile
function loadfile(path, ...)
    if path == "HeadlessWrapper.lua" or path == "Launch.lua" then
        local f = assert(io.open(path))
        local src = f:read("*a")
        f:close()
        return loadstring((src:gsub("^#@[^\n]*","")), "@"..path)
    end
    return native(path,...)
end
function dofile(path) return assert(loadfile(path))() end
dofile("HeadlessWrapper.lua")
assert(build)

local json = require("dkjson")
local root = "../../../spikes/"
local file = assert(io.open(root.."fixtures/known.xml"))
local known = file:read("*a")
file:close()
local function stats()
    local result = {points={build.spec:CountAllocNodes()}}
    local o = build.calcsTab.mainOutput
    for k in ("TotalDPS CombinedDPS TotalEHP Life Spirit SpiritUnreserved FireResist ColdResist LightningResist ChaosResist Str Dex Int"):gmatch("%S+") do
        result[k] = assert(o[k], k)
    end
    for _,a in ipairs({"Str","Dex","Int"}) do
        result["Req"..a] = o["Req"..a] or tonumber(o["Req"..a.."String"]) or json.null
    end
    return result
end

local function calculate(q)
    if q.op == "export" then return dofile(root.."export.lua")(known,q.text) end
    if q.op == "index" then return dofile(root.."index.lua") end
    if q.op == "construct" then
        local xml = dofile(root.."construct.lua")(q)
        local r = stats()
        r.xml = xml
        r.passes = build.outputRevision
        r.warnings = build.controls.warnings.lines
        return r
    elseif q.op == "load" then
        loadBuildFromXML(q.xml or known,"Phase0")
    elseif q.op == "edit" then
        local s = build.spec
        local n = s.nodes[18407]
        if q.add then s:AllocNode(n) else s:DeallocNode(n) end
        assert((not not n.alloc) == q.add)
        for _,id in ipairs(q.add and {22419,18407} or {22419}) do
            s:SwitchAttributeNode(id,q.add and 1 or 3)
            s:ReplaceNode(s.nodes[id],assert(s.hashOverrides[id]))
            s.tree:ProcessStats(s.nodes[id])
        end
        build.buildFlag = true
        runCallback("OnFrame")
    else error("unknown op") end
    local r = stats()
    if q.final then r.passes=build.outputRevision; r.warnings=build.controls.warnings.lines end
    if q.save then r.xml = build:SaveDB("code") end
    return r
end

local function send(value)
    io.write("@@",json.encode(value),"\n")
    io.flush()
end
send({ready=true})
for line in io.lines() do
    local ok, result = xpcall(function() return calculate(assert(json.decode(line))) end,debug.traceback)
    send(ok and result or {error=result})
end
