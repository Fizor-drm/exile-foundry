#@ SimpleGraphic
-- Run as a separate SimpleGraphic entry point in a disposable desktop copy.
-- Exercise the desktop Import tab with a local PoB code; never fetch a URL.
dofile("Launch.lua")
local frame=launch.OnFrame
local frames=0
local function verify(self)
    local b=self.main.modes.BUILD
    if not b or not b.importTab then return end
    frames=frames+1
    if frames==4 then
        local file=assert(io.open("../phase1.code"))
        local code=file:read("*a")
        file:close()
        assert(code:match("^[%w_%-]+=*$"))
        local tab=b.importTab
        tab.controls.importCodeIn:SetText(code,true)
        assert(tab.importCodeValid and tab.importCodeXML and not tab.importCodeSite)
        tab.controls.importCodeMode.selIndex=2
        tab.controls.importCodeIn.enterFunc()
    elseif frames==12 then
        assert(b.buildName=="Imported build")
        local out=assert(io.open("../verified.xml","w"))
        out:write(b:SaveDB("code"))
        out:close()
    end
end
local proxy=setmetatable({},{__index=launch})
function proxy:OnFrame()
    frame(launch)
    if frames<12 then verify(launch) end
end
function proxy:OnInit() launch:OnInit() end
SetMainObject(proxy)
