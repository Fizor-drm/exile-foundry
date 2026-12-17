-- Windows x64, identical clock source for all Lua measurements.
local ffi=require("ffi")
ffi.cdef[[
void *GetCurrentProcess(void);
int QueryPerformanceCounter(int64_t *);
int QueryPerformanceFrequency(int64_t *);
int GetProcessTimes(void*, uint64_t*,uint64_t*,uint64_t*,uint64_t*);
typedef struct {
 uint32_t size, faults;
 size_t peak, working, pagedPeak, paged, nonPagedPeak, nonPaged, pagefile, pagefilePeak;
} WorkingSet;
int K32GetProcessMemoryInfo(void *, WorkingSet *, uint32_t);
]]
local C=ffi.C
local proc=C.GetCurrentProcess()
local t=ffi.new("int64_t[1]")
local p=ffi.new("uint64_t[4]")
local mem=ffi.new("WorkingSet[1]")
local size=ffi.sizeof(mem)
assert(C.QueryPerformanceFrequency(t)~=0)
local scale=1000/tonumber(t[0])
local function now()
    C.QueryPerformanceCounter(t)
    return tonumber(t[0])*scale
end
local function cpu()
    assert(C.GetProcessTimes(proc,p,p+1,p+2,p+3)~=0)
    return tonumber(p[2]+p[3])/10000
end
local function rss()
    assert(C.K32GetProcessMemoryInfo(proc,mem,size)~=0)
    return tonumber(mem[0].working)
end
return {now=now,cpu=cpu,rss=rss}
