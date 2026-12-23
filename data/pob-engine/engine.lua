-- Long-lived Path of Building process. One request per line on stdin:
--   <id>\t<base64 of a JSON request {op, key, xml, args}>   (ops.lua says what each op does)
-- One JSON reply per line on stdout, prefixed "@@". Loads PoB's data once (about 3 s), then each build is fast.
-- PoB files start with a "#@" marker line; newer LuaJIT builds (Windows, scoop) only skip "#!" lines, so strip it ourselves.
-- LuaJIT's compiler now and then crashes (access violation) on PoB under Windows; interpreted is about as fast here.
if jit and package.config:sub(1, 1) == "\\" then jit.off() end
local realIoStderr = io.stderr
local rawLoadfile = loadfile
local function loadfileStripped(name, ...)
	if not name then return rawLoadfile(name, ...) end
	local f = io.open(name, "rb")
	-- An installed PoB lacks the headless files a git checkout has; fall back to the vendored (identical) copies next to engine.lua.
	if not f and (name == "HeadlessWrapper.lua" or name == "_SimpleGraphic.def.lua") then f = io.open(os.getenv("ENGINE_DIR") .. "/" .. name, "rb") end
	if not f then return nil, "cannot open " .. name end
	local src = f:read("*a"); f:close()
	return loadstring((src:gsub("^#[^\n]*", "")), "@" .. name)
end
loadfile = loadfileStripped
dofile = function(name) local f, err = loadfileStripped(name); if not f then error(err, 0) end return f() end
-- HeadlessWrapper blocks in io.read("*l") after a startup failure (promptMsg), which would hang on
-- our stdin pipe or let a broken PoB reach READY when stdin is closed. Neutralize it and fail loud.
local realIoRead = io.read
io.read = function() return nil end
local okHeadless, headlessErr = pcall(dofile, "HeadlessWrapper.lua")
io.read = realIoRead
if not okHeadless then
	realIoStderr:write("PoB startup failed: " .. tostring(headlessErr) .. "\n")
	realIoStderr:flush()
	os.exit(1)
end
if __mainObject__ and __mainObject__.promptMsg then
	local msg = tostring(__mainObject__.promptMsg):gsub("%^%d", "")
	realIoStderr:write("PoB startup failed: " .. msg .. "\n")
	realIoStderr:flush()
	os.exit(1)
end
local dkjson = require("dkjson")
local base64 = require("base64")
local ops = dofile(os.getenv("ENGINE_DIR") .. "/ops.lua")

local real_stdout = io.stdout
real_stdout:write("READY\n")
real_stdout:flush()
for line in io.stdin:lines() do
	local id, b64 = line:match("^([^\t]+)\t(.*)$")
	local ok, res = pcall(function()
		local req = dkjson.decode(base64.decode(b64))
		if type(req) ~= "table" then error("request is not JSON") end
		return ops.handle(req)
	end)
	local reply
	if ok then
		reply = { id = id, ok = true, result = res }
	else
		reply = { id = id, ok = false, error = (tostring(res):gsub("^[^\n]-%.lua:%d+: ", "")) }
	end
	real_stdout:write("@@" .. dkjson.encode(reply) .. "\n")
	real_stdout:flush() -- Windows (UCRT) treats "line" buffering as full buffering
end
