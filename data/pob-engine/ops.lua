-- What exile-mcp asks Path of Building to do with one build. Loaded by engine.lua, which keeps one PoB per process.
-- What-ifs use PoB's own calculator (GetMiscCalculator, behind its passive tooltips), so the build is never changed.
local M = {}
local loadedKey = nil

local function num(v) if type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge then return v end return 0 end

-- DPS of the build's main skill (plus its minion's) and PoB's total effective hit pool.
local function numbers(o)
	return { dps = num(o.CombinedDPS) + (o.Minion and num(o.Minion.CombinedDPS) or 0), ehp = num(o.TotalEHP) }
end

-- A load that fails partway leaves the previous character in place, so compare what PoB holds with the XML's <Build> header.
local function checkIdentity(xml)
	local tag = xml:match("<Build%s[^>]*>")
	if not tag then return end
	local got = { className = build.spec.curClassName, ascendClassName = build.spec.curAscendClassName, level = tostring(build.characterLevel) }
	for k, v in pairs(got) do
		local want = tag:match("%s" .. k .. '="([^"]*)"')
		if want and want ~= "" and want ~= v then error(string.format("stale build: asked for %s=%s, engine holds %s", k, want, v)) end
	end
end

-- Loads the build unless this process already holds it.
local function ensure(req)
	if loadedKey and loadedKey == req.key then return end
	loadedKey = nil
	if not req.xml or not req.xml:find("<PathOfBuilding2", 1, true) then error("not a PoE2 Path of Building build") end
	newBuild()
	local name = "b" .. tostring(req.key)
	loadBuildFromXML(req.xml, name)
	runCallback("OnFrame")
	if not build or build.buildName ~= name then error("Path of Building could not load this build") end
	checkIdentity(req.xml)
	loadedKey = req.key
end

-- PoB's power report for nearby Notables, Keystones and jewel sockets: what each one, with its shortest path, adds.
function M.passives(args)
	local maxDist = args.maxDistance or 6
	local spec = build.spec
	local calc, baseOut = build.calcsTab:GetMiscCalculator()
	local activeSet = build.itemsTab.activeItemSet.useSecondWeaponSet and 2 or 1
	local usableSet = args.weaponSet or activeSet -- whose points the caller would spend
	local cache, found, inactiveOnly = {}, {}, 0
	for id, node in pairs(spec.nodes) do
		local kind = (node.type == "Socket" or node.containJewelSocket) and "jewel"
			or node.type == "Keystone" and "keystone" or node.type == "Notable" and "notable"
		if kind and not node.alloc and not node.ascendancyName and node.path and (node.pathDist or 1000) <= maxDist then
			local path, blocked = node.path, false
			local weaponSet = node.pathRoot and node.pathRoot.allocMode or 0
			local globalPoints, skip
			if weaponSet ~= 0 then
				local global = spec:GetAllocationPath(node, 0) -- shortest path using global points only
				globalPoints = global and #global or nil
				local reachable = global and #global <= maxDist
				-- Keystones and jewel sockets need an unbroken global path. A passive taken with the points of a
				-- weapon set that isn't in use adds nothing, so it needs one too.
				if kind ~= "notable" or weaponSet ~= usableSet then
					if reachable then path, weaponSet = global, 0
					elseif kind ~= "notable" then blocked = true
					else skip, inactiveOnly = true, inactiveOnly + 1 end
				end
			end
			local set, ids, names, key = {}, {}, {}, {}
			for i = #path, 1, -1 do -- PoB lists the target first: report tree side first
				local p = path[i]
				set[p] = true
				ids[#ids + 1] = p.id
				names[#names + 1] = p.dn
				key[#key + 1] = p.id
			end
			table.sort(key)
			key = table.concat(key, ",")
			if not skip then
				cache[key] = cache[key] or numbers(calc({ addNodes = set }))
				found[#found + 1] = { id = id, name = node.dn, kind = kind, lines = node.sd, path_ids = ids, path_names = names,
					weapon_set = weaponSet ~= 0 and weaponSet or nil, global_points = weaponSet ~= 0 and globalPoints or nil,
					blocked = blocked, stats = cache[key] }
			end
		end
	end
	local group = build.calcsTab.mainEnv and build.calcsTab.mainEnv.player.mainSkill
	return { base = numbers(baseOut), nodes = found, main_skill = group and group.activeEffect.grantedEffect.name or nil,
		active_weapon_set = activeSet, inactive_only = inactiveOnly }
end

-- What each named Notable adds as the amulet's anoint. It replaces the current anoint, the way PoB's Anoint tooltip
-- compares, so the numbers are the net change. Without an amulet the Notable is just allocated.
function M.anoints(args)
	local calc, baseOut = build.calcsTab:GetMiscCalculator()
	local items = build.itemsTab
	local slot = items.activeItemSet["Amulet"]
	local amulet = slot and items.items[slot.selItemId]
	local found = {}
	for _, name in ipairs(args.names or {}) do
		local node = build.spec:ResolveGrantedPassiveNodes(name)[1]
		if node then
			local override = { addNodes = { [node] = true } }
			if amulet then
				local item = new("Item"):Item(amulet:BuildRaw())
				item.id = amulet.id
				item.enchantModLines[1] = { enchant = true, line = "Allocates " .. node.dn }
				item:BuildAndParseRaw()
				override = { repSlotName = "Amulet", repItem = item }
			end
			found[#found + 1] = { name = name, stats = numbers(calc(override)) }
		end
	end
	local group = build.calcsTab.mainEnv and build.calcsTab.mainEnv.player.mainSkill
	return { base = numbers(baseOut), nodes = found, main_skill = group and group.activeEffect.grantedEffect.name or nil }
end

-- One request: { op, key, xml, args }. Returns a table to send back.
function M.handle(req)
	if req.op ~= "passives" and req.op ~= "anoints" then error("unknown op " .. tostring(req.op)) end
	ensure(req)
	return M[req.op](req.args or {})
end

return M
