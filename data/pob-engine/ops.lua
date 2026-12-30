-- What exile-mcp asks Path of Building to do with one build. Loaded by engine.lua, which keeps one PoB per process.
-- What-ifs use PoB's own calculator (GetMiscCalculator, behind its passive tooltips), so the build is never changed.
local M = {}
local loadedKey = nil
local guardedSpecTables = setmetatable({}, { __mode = "k" })
local loadedDroppedItems = {}
local loadedUnmappedPassives = {}

-- PoB2's From Nothing jewels exported without a `Radius:` line leave item.jewelRadiusIndex nil,
-- which crashes PassiveSpec:NodeInKeystoneRadius and PassiveSpec:NodesInIntuitiveLeapLikeRadius.
local function guardSpecTable(tbl)
	if type(tbl) ~= "table" or guardedSpecTables[tbl] then return end
	guardedSpecTables[tbl] = true
	if type(tbl.NodeInKeystoneRadius) == "function" then
		local origNodeInKeystoneRadius = tbl.NodeInKeystoneRadius
		tbl.NodeInKeystoneRadius = function(self, keystoneNames, nodeId, radiusIndex)
			if radiusIndex == nil then return false end
			return origNodeInKeystoneRadius(self, keystoneNames, nodeId, radiusIndex)
		end
	end
	if type(tbl.NodesInIntuitiveLeapLikeRadius) == "function" then
		local origNodesInIntuitiveLeapLikeRadius = tbl.NodesInIntuitiveLeapLikeRadius
		tbl.NodesInIntuitiveLeapLikeRadius = function(self, node)
			if self and self.jewels and node and self.jewels[node.id] and self.jewels[node.id] > 0 then
				local item = self.GetJewel and self:GetJewel(self.jewels[node.id])
				if not item or item.jewelRadiusIndex == nil then return {} end
			end
			return origNodesInIntuitiveLeapLikeRadius(self, node)
		end
	end
end

local function installRadiusGuards()
	if _G.PassiveSpecClass then guardSpecTable(_G.PassiveSpecClass) end
	if _G.PassiveSpec then guardSpecTable(_G.PassiveSpec) end
	if build and build.spec then
		guardSpecTable(build.spec)
		local mt = getmetatable(build.spec)
		if mt and type(mt.__index) == "table" then guardSpecTable(mt.__index) end
	end
end

-- Compare `<Slot name="..." itemId="N">` in the active ItemSet (or <Items> block) against
-- `build.itemsTab.items` after loadBuildFromXML to surface items that vanished silently.
local function findDroppedItems(xml)
	local dropped = {}
	if type(xml) ~= "string" then return dropped end
	local itemsTab = build and build.itemsTab
	local loadedItems = itemsTab and itemsTab.items
	if type(loadedItems) ~= "table" then return dropped end

	local itemsAttrs, itemsBody = xml:match("<Items%s*([^>]*)>(.-)</Items>")
	if not itemsBody then return dropped end

	local activeSetId = itemsAttrs and itemsAttrs:match('activeItemSet="([^"]*)"')
	local slotSource = itemsBody
	local foundAnySet = false
	local firstSetBody = nil
	for setAttrs, setBody in itemsBody:gmatch("<ItemSet%s*([^>]*)>(.-)</ItemSet>") do
		foundAnySet = true
		if not firstSetBody then firstSetBody = setBody end
		local sid = setAttrs:match('id="([^"]*)"')
		if activeSetId and sid == activeSetId then
			slotSource = setBody
			firstSetBody = nil
			break
		end
	end
	if foundAnySet and firstSetBody then
		slotSource = firstSetBody
	end

	for slotTag in slotSource:gmatch("<Slot%s+([^>]*)>") do
		local slotName = slotTag:match('name="([^"]*)"')
		local rawId = slotTag:match('itemId="([^"]*)"')
		local id = tonumber(rawId)
		if slotName and id and id > 0 and not loadedItems[id] then
			dropped[#dropped + 1] = { slot = slotName, item_id = id }
		end
	end
	return dropped
end

-- Compare allocated node IDs in the active <Spec nodes="..."> XML against build.spec.nodes
-- (and check build.spec.allocNodes) to surface passives missing from the loaded tree.
local function findUnmappedPassives(xml)
	local unmapped, seen = {}, {}
	local function add(id)
		local n = tonumber(id)
		if n and n > 0 and not seen[n] then
			seen[n] = true
			unmapped[#unmapped + 1] = n
		end
	end
	local spec = build and build.spec
	local nodes = spec and spec.nodes
	if type(nodes) ~= "table" then return unmapped end

	if type(xml) == "string" then
		local treeAttrs, treeBody = xml:match("<Tree%s*([^>]*)>(.-)</Tree>")
		if treeBody then
			local activeSpec = tonumber(treeAttrs and treeAttrs:match('activeSpec="([^"]*)"'))
			local specIdx, chosenAttrs, firstAttrs = 0, nil, nil
			for specAttrs in treeBody:gmatch("<Spec%s+([^>]*)>") do
				specIdx = specIdx + 1
				if not firstAttrs then firstAttrs = specAttrs end
				if activeSpec and specIdx == activeSpec then
					chosenAttrs = specAttrs
					break
				end
			end
			local attrs = chosenAttrs or firstAttrs
			local rawNodes = attrs and attrs:match('nodes="([^"]*)"')
			if rawNodes then
				for tok in rawNodes:gmatch("%d+") do
					local id = tonumber(tok)
					if id and not nodes[id] then add(id) end
				end
			end
		end
	end

	if type(spec.allocNodes) == "table" then
		for id, node in pairs(spec.allocNodes) do
			local nid = tonumber(id) or (type(node) == "table" and tonumber(node.id))
			if nid and not nodes[nid] then add(nid) end
		end
	end

	table.sort(unmapped)
	return unmapped
end

-- Collect unparsed/unrecognized mod lines across equipped non-swap gear items.
local function findUnparsedModLines()
	local out, seen = {}, {}
	local itemsTab = build and build.itemsTab
	if not itemsTab or type(itemsTab.items) ~= "table" then return out end
	local function push(slotName, line)
		local cleaned = plain(line):gsub("^%s+", ""):gsub("%s+$", "")
		if cleaned == "" then return end
		local key = tostring(slotName) .. "\0" .. cleaned
		if seen[key] then return end
		seen[key] = true
		out[#out + 1] = { slot = tostring(slotName), line = cleaned }
	end
	local function inspectItem(slotName, item)
		if type(item) ~= "table" then return end
		for _, lines in ipairs({ item.enchantModLines, item.runeModLines, item.implicitModLines, item.explicitModLines }) do
			if type(lines) == "table" then
				for _, l in ipairs(lines) do
					if type(l) == "table" and l.extra then
						push(slotName, l.line or l.extra)
					end
				end
			end
		end
		if type(item.unknown) == "table" then
			for _, u in ipairs(item.unknown) do
				if type(u) == "string" then
					push(slotName, u)
				elseif type(u) == "table" and type(u.line) == "string" then
					push(slotName, u.line)
				end
			end
		end
	end
	for _, slot in ipairs(itemsTab.orderedSlots or {}) do
		local slotName = slot and slot.slotName
		if slotName and not tostring(slotName):find("Swap", 1, true) then
			local item = slot.selItemId and itemsTab.items[slot.selItemId]
			if item then inspectItem(slotName, item) end
		end
	end
	return out
end

local function collectNotCounted()
	local dropped = {}
	for _, d in ipairs(loadedDroppedItems or {}) do
		dropped[#dropped + 1] = d
	end
	local unmapped = {}
	for _, id in ipairs(loadedUnmappedPassives or {}) do
		unmapped[#unmapped + 1] = id
	end
	local ok, unparsed = pcall(findUnparsedModLines)
	return {
		dropped_items = dropped,
		unmapped_passives = unmapped,
		unparsed_mod_lines = (ok and type(unparsed) == "table") and unparsed or {},
	}
end

local function round1(v)
	return math.floor(v * 10 + 0.5) / 10
end

local function slotImpactDps(o)
	if type(o) ~= "table" then return 0 end
	local full = num(o.FullDPS)
	if full > 0 then return full end
	return num(o.CombinedDPS) + (o.Minion and num(o.Minion.CombinedDPS) or 0)
end

local function statsMatchCore(a, b)
	return slotImpactDps(a) == slotImpactDps(b)
		and num(a.TotalEHP) == num(b.TotalEHP)
		and num(a.Life) == num(b.Life)
		and num(a.EnergyShield) == num(b.EnergyShield)
		and num(a.FireResist) == num(b.FireResist)
		and num(a.ColdResist) == num(b.ColdResist)
		and num(a.LightningResist) == num(b.LightningResist)
		and num(a.ChaosResist) == num(b.ChaosResist)
		and num(a.Spirit) == num(b.Spirit)
end

-- Per-worn-slot marginal if_removed deltas using GetMiscCalculator without touching socketed gems.
local function computeSlotImpacts()
	local impacts = {}
	local itemsTab = build and build.itemsTab
	local calcsTab = build and build.calcsTab
	if not itemsTab or not calcsTab or type(calcsTab.GetMiscCalculator) ~= "function" then
		return impacts
	end
	local okCalc, calc, baseOut = pcall(function() return calcsTab:GetMiscCalculator() end)
	if not okCalc or type(calc) ~= "function" or type(baseOut) ~= "table" then
		return impacts
	end
	local baseDps = slotImpactDps(baseOut)
	local baseEhp = num(baseOut.TotalEHP)
	local baseLife = num(baseOut.Life)
	local baseEs = num(baseOut.EnergyShield)
	local baseFire = num(baseOut.FireResist)
	local baseCold = num(baseOut.ColdResist)
	local baseLight = num(baseOut.LightningResist)
	local baseChaos = num(baseOut.ChaosResist)
	local baseSpirit = num(baseOut.Spirit)

	for _, slot in ipairs(itemsTab.orderedSlots or {}) do
		local slotName = slot and slot.slotName
		local equipped = slot and slot.selItemId and slot.selItemId > 0 and itemsTab.items[slot.selItemId]
		if slotName and equipped and not tostring(slotName):find("Swap", 1, true) and not tostring(slotName):find("^Jewel ") then
			local okRem, out = pcall(function()
				return calc({ repSlotName = slotName, repItem = nil })
			end)
			if not okRem or type(out) ~= "table" or statsMatchCore(out, baseOut) then
				local okAlt, outAlt = pcall(function()
					return calc({ removeItem = equipped })
				end)
				if okAlt and type(outAlt) == "table" then
					out = outAlt
				elseif not okRem or type(out) ~= "table" then
					out = nil
				end
			end
			if type(out) == "table" then
				local remDps = slotImpactDps(out)
				local remEhp = num(out.TotalEHP)
				impacts[#impacts + 1] = {
					slot = tostring(slotName),
					item_name = plain(equipped.name or equipped.baseName or ""),
					dps_delta_pct = baseDps > 0 and round1((remDps - baseDps) / baseDps * 100) or 0,
					ehp_delta_pct = baseEhp > 0 and round1((remEhp - baseEhp) / baseEhp * 100) or 0,
					life_delta = math.floor((num(out.Life) - baseLife) + 0.5),
					es_delta = math.floor((num(out.EnergyShield) - baseEs) + 0.5),
					fire_res_delta = math.floor((num(out.FireResist) - baseFire) + 0.5),
					cold_res_delta = math.floor((num(out.ColdResist) - baseCold) + 0.5),
					lightning_res_delta = math.floor((num(out.LightningResist) - baseLight) + 0.5),
					chaos_res_delta = math.floor((num(out.ChaosResist) - baseChaos) + 0.5),
					spirit_delta = math.floor((num(out.Spirit) - baseSpirit) + 0.5),
				}
			end
		end
	end
	return impacts
end

local function num(v) if type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge then return v end return 0 end
local function plain(s) return (tostring(s or ""):gsub("%^x%x%x%x%x%x%x", ""):gsub("%^%d", "")) end

-- PoB2 counts Barrage's repeats on every shot of the main skill and ignores its cooldown, so the
-- DPS is that of a Barrage-empowered shot. Calls read(calcFunc, calcBase) with Barrage switched off.
-- Returns nil when there is no active BarragePlayer gem or when Barrage sits in build.mainSocketGroup.
local function withoutBarrage(b, read)
	local gems = {}
	for index, group in ipairs(b.skillsTab and b.skillsTab.socketGroupList or {}) do
		for _, gem in ipairs(group.enabled and group.gemList or {}) do
			if gem.enabled and gem.skillId == "BarragePlayer" then
				if index == b.mainSocketGroup then return nil end
				gems[#gems + 1] = gem
			end
		end
	end
	if #gems == 0 then return nil end
	for _, gem in ipairs(gems) do gem.enabled = false end
	wipeGlobalCache()
	local ok, result = pcall(function() return read(b.calcsTab.calcs.getMiscCalculator(b)) end)
	for _, gem in ipairs(gems) do gem.enabled = true end
	wipeGlobalCache()
	return ok and result or nil
end

-- Resistances that change nothing about damage taken: Chaos under Chaos Inoculation,
-- and any element flagged SelfIgnore<El>Resistance (e.g. Doryani's Prototype for Lightning).
local function ignoredResists(b, o, override)
	local ignored = {}
	local ok, env = pcall(b.calcsTab.calcs.initEnv, b, "CALCULATOR", override)
	for _, el in ipairs({ "Fire", "Cold", "Lightning", "Chaos" }) do
		if (ok and env and env.modDB and env.modDB:Flag(nil, "SelfIgnore" .. el .. "Resistance"))
			or (el == "Chaos" and o and o.ChaosInoculation) then
			ignored[#ignored + 1] = el .. "Resist"
		end
	end
	return ignored
end

local function dpsNoBarrage(b, useFullDPS)
	return withoutBarrage(b, function(calcFunc, calcBase)
		local out = useFullDPS and calcFunc({}, true) or calcBase
		if not out then return nil end
		local minionDps = out.Minion and num(out.Minion.CombinedDPS) or 0
		if useFullDPS and num(out.FullDPS) > 0 then return num(out.FullDPS) end
		return num(out.CombinedDPS) + minionDps
	end)
end

-- DPS of the build's main skill (plus its minion's), PoB's total effective hit pool, capped resists, Spirit and attributes.
local function numbers(o)
	return { dps = num(o.CombinedDPS) + (o.Minion and num(o.Minion.CombinedDPS) or 0), ehp = num(o.TotalEHP),
		fire = num(o.FireResist), cold = num(o.ColdResist), lightning = num(o.LightningResist), chaos = num(o.ChaosResist),
		spirit = num(o.Spirit), spirit_unreserved = num(o.SpiritUnreserved),
		Str = num(o.Str), ReqStr = num(o.ReqStr), Dex = num(o.Dex), ReqDex = num(o.ReqDex), Int = num(o.Int), ReqInt = num(o.ReqInt) }
end

-- A load that fails partway leaves the previous character in place, so compare what PoB holds with the XML's <Build> header.
local function checkIdentity(xml)
	local tag = xml:match("<Build%s[^>]*>")
	if not tag then return end
	local got = { className = build.spec.curClassName, ascendClassName = build.spec.curAscendClassName, level = tostring(build.characterLevel) }
	-- characterLevelAutoMode lets PoB set the level from the tree, so the header level is not an identity constraint.
	local autoLevel = tag:find('characterLevelAutoMode="true"', 1, true) ~= nil
	for k, v in pairs(got) do
		if k ~= "level" or not autoLevel then
			local want = tag:match("%s" .. k .. '="([^"]*)"')
			if want and want ~= "" and want ~= v then error(string.format("stale build: asked for %s=%s, engine holds %s", k, want, v)) end
		end
	end
end

-- PoB 0.27+ keeps campaign quest rewards as passive-tree nodes, so a build saved without them (older PoB) loses their
-- Spirit, life and resists. For an endgame character, allocate the fixed-reward ones unless the build already has any.
-- Choose-one rewards stay unassumed (PoB would otherwise apply their first option). Older PoB has no such nodes, so this does nothing there.
local ENDGAME_LEVEL = 65
local function allocCampaignQuestNodes()
	if (build.characterLevel or 0) < ENDGAME_LEVEL then return end
	local spec, todo = build.spec, {}
	for _, node in pairs(spec.nodes) do
		if node.isQuestReward then
			if node.alloc then return end
			-- shortcut: Logbook boons are not in PoB's campaign quest list, so they are treated as optional; revisit if that changes.
			if not node.isMultipleChoiceVariant and not node.options and node.sd and #node.sd > 0 and not tostring(node.iname or node.stringId or ""):find("Logbook", 1, true) then
				todo[#todo + 1] = node
			end
		end
	end
	if #todo == 0 then return end
	for _, n in ipairs(todo) do spec:AllocNode(n) end
	spec:BuildAllDependsAndPaths()
	build.buildFlag = true
	runCallback("OnFrame")
end

-- Loads the build unless this process already holds it.
local function ensure(req)
	if loadedKey and loadedKey == req.key then return end
	loadedKey = nil
	loadedDroppedItems = {}
	loadedUnmappedPassives = {}
	if not req.xml or not req.xml:find("<PathOfBuilding2", 1, true) then error("not a PoE2 Path of Building build") end
	newBuild()
	installRadiusGuards()
	local name = "b" .. tostring(req.key)
	loadBuildFromXML(req.xml, name)
	installRadiusGuards()
	runCallback("OnFrame")
	if not build or build.buildName ~= name then error("Path of Building could not load this build") end
	checkIdentity(req.xml)
	loadedDroppedItems = findDroppedItems(req.xml)
	local okUnmapped, unmapped = pcall(findUnmappedPassives, req.xml)
	loadedUnmappedPassives = (okUnmapped and type(unmapped) == "table") and unmapped or {}
	if req.campaignQuests then allocCampaignQuestNodes() end
	loadedKey = req.key
end

local mutate -- defined below; passives uses it for main-skill and config changes

local function activeWeaponSet()
	local set = build.itemsTab and build.itemsTab.activeItemSet
	if not set then return 1 end
	return tonumber(set.weaponSet) or (set.useSecondWeaponSet and 2 or 1)
end

local function setActiveWeaponSet(ws)
	local set = build.itemsTab and build.itemsTab.activeItemSet
	if not set then return end
	if set.weaponSet ~= nil or ws == 3 then
		set.weaponSet = ws
	else
		set.useSecondWeaponSet = (ws == 2)
	end
end

local function effectiveWeaponSet()
	return (build.calcsTab and build.calcsTab.mainEnv and tonumber(build.calcsTab.mainEnv.weaponSet))
		or activeWeaponSet()
end

-- PoB's power report for nearby Notables, Keystones and jewel sockets: what each one, with its shortest path, adds.
-- args.changes (mainSkill / config) are applied first; the build is then left changed, so the next request reloads it.
function M.passives(args)
	if args.changes and #args.changes > 0 then
		loadedKey = nil
		for _, ch in ipairs(args.changes) do
			local err = mutate(ch)
			if err then error(err, 0) end
		end
		runCallback("OnFrame")
	end
	local maxDist = args.maxDistance or 6
	local spec = build.spec
	local calc, baseOut = build.calcsTab:GetMiscCalculator()
	local activeSet = activeWeaponSet()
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
	local res = { base = numbers(baseOut), nodes = found, main_skill = group and group.activeEffect.grantedEffect.name or nil,
		main_socket_group = build.mainSocketGroup, active_weapon_set = activeSet, inactive_only = inactiveOnly }
	if args.evalUnallocatedSockets then
		local maxPoints = tonumber(args.maxPoints or args.max_points) or 8
		local probeRaw = args.probeJewelRaw or args.normalJewelRaw
		local rareRaw = args.rareJewelRaw or args.sinisterJewelRaw or probeRaw
		local probeItem, rareItem
		if probeRaw and probeRaw ~= "" then
			local okP, it = pcall(function() return new("Item"):Item(probeRaw) end)
			if okP and it and it.base then probeItem = it end
		end
		if rareRaw and rareRaw ~= "" then
			if rareRaw == probeRaw and probeItem then
				rareItem = probeItem
			else
				local okR, it = pcall(function() return new("Item"):Item(rareRaw) end)
				if okR and it and it.base then rareItem = it end
			end
		end
		local sinisterSet = {}
		for _, sid in ipairs(args.sinisterIds or {}) do
			local nid = tonumber(sid)
			if nid then sinisterSet[nid] = true end
		end
		local function isSinisterNode(n)
			if sinisterSet[n.id] then return true end
			if n.noRadius == true then return true end
			local lower = tostring(n.dn or ""):lower()
			return lower:find("sinister", 1, true) ~= nil or lower:find("zarokh", 1, true) ~= nil
		end
		-- Global-reachable unallocated jewel sockets within maxPoints (pathRoot.allocMode == 0).
		local candidates = {}
		for id, node in pairs(spec.nodes) do
			if (node.type == "Socket" or node.containJewelSocket) and not node.alloc and not node.ascendancyName then
				local path = node.path
				local rootMode = node.pathRoot and node.pathRoot.allocMode or 0
				if not (path and #path > 0 and #path <= maxPoints and rootMode == 0) and spec.GetAllocationPath then
					local okG, gPath = pcall(function() return spec:GetAllocationPath(node, 0) end)
					if okG and gPath and #gPath > 0 and #gPath <= maxPoints then
						path, rootMode = gPath, 0
					else
						path = nil
					end
				end
				if path and #path > 0 and #path <= maxPoints and rootMode == 0 then
					candidates[#candidates + 1] = { id = id, node = node, path = path, points = #path }
				end
			end
		end
		table.sort(candidates, function(a, b) return a.points < b.points or (a.points == b.points and a.id < b.id) end)
		local maxSockets = tonumber(args.maxSockets) or 12
		local unallocated = {}
		for i = 1, math.min(#candidates, maxSockets) do
			local c = candidates[i]
			local pathSet, pathIds, pathNames = {}, {}, {}
			for j = #c.path, 1, -1 do
				local p = c.path[j]
				pathSet[p] = true
				pathIds[#pathIds + 1] = p.id
				pathNames[#pathNames + 1] = p.dn
			end
			local sinister = isSinisterNode(c.node)
			local chosenItem = sinister and rareItem or (probeItem or rareItem)
			local pathStats = numbers(calc({ addNodes = pathSet }))
			local totalStats = pathStats
			if chosenItem then
				local okT, outT = pcall(function()
					return calc({ addNodes = pathSet, repSlotName = "Jewel " .. tostring(c.id), repItem = chosenItem })
				end)
				if okT and outT then totalStats = numbers(outT) end
			end
			unallocated[#unallocated + 1] = {
				id = c.id,
				name = c.node.dn,
				points = c.points,
				path_ids = pathIds,
				path_names = pathNames,
				sinister_socket = sinister or nil,
				jewel_probed = chosenItem and (chosenItem.name or chosenItem.baseName) or nil,
				path_stats = pathStats,
				stats = totalStats,
			}
		end
		-- Time-bounded (~2s) single-passive benchmark at matching small point costs (1-2 pts).
		local t0 = os.clock()
		local bestElsewhere = {}
		local smallCands = {}
		for id, node in pairs(spec.nodes) do
			if not node.alloc and not node.ascendancyName and node.type ~= "Socket" and not node.containJewelSocket
				and node.type ~= "Keystone" and node.type ~= "ClassStart" and node.type ~= "AscendClassStart"
				and node.path and node.pathRoot and (node.pathRoot.allocMode or 0) == 0 and #node.path <= 2 then
				smallCands[#smallCands + 1] = { id = id, node = node, path = node.path, points = #node.path }
			end
		end
		table.sort(smallCands, function(a, b)
			local aNot = a.node.type == "Notable" and 0 or 1
			local bNot = b.node.type == "Notable" and 0 or 1
			if aNot ~= bNot then return aNot < bNot end
			if a.points ~= b.points then return a.points < b.points end
			return a.id < b.id
		end)
		for _, sc in ipairs(smallCands) do
			if os.clock() - t0 >= 2.0 then break end
			local pSet = {}
			for j = 1, #sc.path do pSet[sc.path[j]] = true end
			local okS, outS = pcall(function() return calc({ addNodes = pSet }) end)
			if okS and outS then
				local st = numbers(outS)
				local curBest = bestElsewhere[sc.points]
				if not curBest or st.dps > curBest.stats.dps then
					bestElsewhere[sc.points] = { id = sc.id, name = sc.node.dn, points = sc.points, stats = st }
				end
			end
		end
		local bestList = {}
		for pts = 1, 2 do
			if bestElsewhere[pts] then bestList[#bestList + 1] = bestElsewhere[pts] end
		end
		res.unallocated_sockets = unallocated
		res.best_elsewhere = bestList
	end
	return res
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
				local replaced = false
				for i, l in ipairs(item.enchantModLines) do
					if l.line and l.line:match("^Allocates ") then
						item.enchantModLines[i] = { enchant = true, line = "Allocates " .. node.dn }
						replaced = true
						break
					end
				end
				if not replaced then
					item.enchantModLines[#item.enchantModLines + 1] = { enchant = true, line = "Allocates " .. node.dn }
				end
				item:BuildAndParseRaw()
				override = { repSlotName = "Amulet", repItem = item }
			end
			found[#found + 1] = { name = name, stats = numbers(calc(override)) }
		end
	end
	local group = build.calcsTab.mainEnv and build.calcsTab.mainEnv.player.mainSkill
	return { base = numbers(baseOut), nodes = found, main_skill = group and group.activeEffect.grantedEffect.name or nil }
end

-- Each candidate item (raw PoB item text) equipped in its slot, compared by PoB's own calculator.
function M.items(args)
	local calc, baseOut = build.calcsTab:GetMiscCalculator()
	local found = {}
	for i, c in ipairs(args.candidates or {}) do
		local ok, res = pcall(function()
			local item = new("Item"):Item(c.raw)
			if not item.base then error("Path of Building does not know this item base") end
			local unread = {}
			for _, lines in ipairs({ item.enchantModLines, item.runeModLines, item.implicitModLines, item.explicitModLines }) do
				for _, l in ipairs(lines or {}) do
					if l.extra then unread[#unread + 1] = l.line end
				end
			end
			return { stats = numbers(calc({ repSlotName = c.slot, repItem = item })), unread = unread }
		end)
		found[i] = ok and res or { error = tostring(res) }
	end
	local group = build.calcsTab.mainEnv and build.calcsTab.mainEnv.player.mainSkill
	local baseStats = numbers(baseOut)
	local ignored = ignoredResists(build, baseOut)
	if #ignored > 0 then baseStats.ignored_resists = ignored end
	local noBarrage = dpsNoBarrage(build, false)
	if noBarrage ~= nil then baseStats.dps_without_barrage = noBarrage end
	return { base = baseStats, items = found, main_skill = group and group.activeEffect.grantedEffect.name or nil }
end

-- Each candidate rune/soul core socketed into the target slot via GetMiscCalculator() in one pass.
function M.runes(args)
	local slotName = args.slot or "Weapon 1"
	local items = build.itemsTab
	local slot = items.activeItemSet[slotName] or items.slots[slotName]
	local equipped = slot and items.items[slot.selItemId]
	if not equipped then error("no item equipped in slot " .. tostring(slotName)) end
	local locked = equipped.corrupted or equipped.sanctified or equipped.mirrored
	local validMeta = {}
	if items.GetValidRunesForItem then
		local okValid, list = pcall(function() return items:GetValidRunesForItem(equipped) end)
		if okValid and type(list) == "table" then
			for _, rune in ipairs(list) do
				if rune and rune.name and rune.name ~= "None" then
					validMeta[rune.name] = rune
				end
			end
		end
	end
	local runeDb = data and data.itemMods and data.itemMods.Runes or {}
	local function runeAllowsLocked(runeName, meta)
		if meta and meta.canSocketInCorruptedSanctified then return true end
		local dbEntry = runeDb[runeName]
		if type(dbEntry) == "table" then
			for _, sub in pairs(dbEntry) do
				if type(sub) == "table" and sub.canSocketInCorruptedSanctified then return true end
			end
		end
		return false
	end
	local function runeIsBound(runeName, meta)
		if runeName == "None" or runeName == "" then return false end
		if meta and meta.isSocketBound then return true end
		local dbEntry = runeDb[runeName]
		if type(dbEntry) == "table" then
			for _, sub in pairs(dbEntry) do
				if type(sub) == "table" and sub.isSocketBound then return true end
			end
		end
		return false
	end
	local calc, baseOut = build.calcsTab:GetMiscCalculator()
	local baseRunes = {}
	local hasBoundRune = false
	for i, r in ipairs(equipped.runes or {}) do
		baseRunes[i] = r
		if runeIsBound(r, validMeta[r]) then hasBoundRune = true end
	end
	local socketCount = math.max(#baseRunes, tonumber(equipped.itemSocketCount) or 0)
	local targetIdx = tonumber(args.socketIndex)
	if not targetIdx or targetIdx < 1 then
		targetIdx = nil
		for i, r in ipairs(baseRunes) do
			if r == "None" or r == "" then targetIdx = i; break end
		end
		if not targetIdx then targetIdx = 1 end
	end
	local replacedRune = baseRunes[targetIdx] or "None"
	local replacedBound = runeIsBound(replacedRune, validMeta[replacedRune])
	local function withRunes(runeVec)
		local item = new("Item"):Item(equipped:BuildRaw())
		item.id = equipped.id
		local runes = {}
		for i, r in ipairs(runeVec) do runes[i] = r end
		item.runes = runes
		if (item.itemSocketCount or 0) < #runes then
			item.itemSocketCount = #runes
			item.sockets = {}
			for j = 1, #runes do item.sockets[j] = { color = "S", group = j } end
		end
		item:UpdateRunes()
		item:BuildAndParseRaw()
		return item
	end
	local function withRune(runeName)
		local runes = {}
		for i, r in ipairs(baseRunes) do runes[i] = r end
		while #runes < targetIdx do runes[#runes + 1] = "None" end
		runes[targetIdx] = runeName
		return withRunes(runes)
	end
	local emptyStats = numbers(baseOut)
	if replacedRune ~= "None" and replacedRune ~= "" and not replacedBound and not locked then
		local okEmpty, emptyOut = pcall(function()
			return calc({ repSlotName = slotName, repItem = withRune("None") })
		end)
		if okEmpty and emptyOut then emptyStats = numbers(emptyOut) end
	end
	local found = {}
	for i, runeName in ipairs(args.runes or {}) do
		local meta = validMeta[runeName]
		if not runeDb[runeName] then
			found[i] = { name = runeName, error = "Path of Building does not know rune " .. tostring(runeName) }
		elseif replacedBound then
			found[i] = { name = runeName, error = "socketed rune '" .. tostring(replacedRune) .. "' is socket-bound and cannot be replaced", bound = true }
		elseif runeIsBound(runeName, meta) then
			found[i] = { name = runeName, error = "rune '" .. tostring(runeName) .. "' is socket-bound and skipped from replacement/insertion", bound = true }
		elseif locked and not runeAllowsLocked(runeName, meta) then
			found[i] = { name = runeName, error = "item is corrupted/sanctified/mirrored and rune cannot be socketed into locked items", blocked = true }
		else
			local ok, res = pcall(function()
				local item = withRune(runeName)
				return { name = runeName, stats = numbers(calc({ repSlotName = slotName, repItem = item })) }
			end)
			found[i] = ok and res or { name = runeName, error = tostring(res) }
		end
	end
	local comboResults, combosSkippedReason
	if args.combos and #args.combos > 0 then
		if hasBoundRune then
			combosSkippedReason = "socket_bound"
		else
			comboResults = {}
			for i, vec in ipairs(args.combos) do
				local invalidErr
				for _, rName in ipairs(vec or {}) do
					local meta = validMeta[rName]
					if not runeDb[rName] then
						invalidErr = "unknown rune " .. tostring(rName); break
					elseif runeIsBound(rName, meta) then
						invalidErr = "socket-bound rune " .. tostring(rName); break
					elseif locked and not runeAllowsLocked(rName, meta) then
						invalidErr = "item is corrupted/sanctified/mirrored and rune " .. tostring(rName) .. " cannot be socketed"; break
					end
				end
				if invalidErr then
					comboResults[i] = { runes = vec, error = invalidErr }
				else
					local ok, res = pcall(function()
						local item = withRunes(vec)
						return { runes = vec, stats = numbers(calc({ repSlotName = slotName, repItem = item })) }
					end)
					comboResults[i] = ok and res or { runes = vec, error = tostring(res) }
				end
			end
		end
	end
	local group = build.calcsTab.mainEnv and build.calcsTab.mainEnv.player.mainSkill
	return {
		base = numbers(baseOut),
		empty_base = emptyStats,
		slot = slotName,
		socket_index = targetIdx,
		socket_count = socketCount,
		replaced_rune = replacedRune,
		replaced_rune_bound = replacedBound,
		has_bound_rune = hasBoundRune,
		item_locked = locked and true or false,
		runes = found,
		combos = comboResults,
		combos_skipped_reason = combosSkippedReason,
		main_skill = group and group.activeEffect.grantedEffect.name or nil,
	}
end

local function sharesFamily(a, b)
	for _, x in ipairs(a.gemFamily or {}) do
		for _, y in ipairs(b.gemFamily or {}) do
			if x == y then return true end
		end
	end
	return false
end

-- Effect lines of a support that PoB2 has no calculation for (missing from set.statMap),
-- and whether all described effect lines are uncalculated.
local function notCalculated(gemData)
	if not gemData then return nil end
	local lines, calculated, silent = {}, false, false
	for _, effect in ipairs(gemData.grantedEffectList or {}) do
		for _, set in ipairs(effect.support and effect.statSets or {}) do
			local ok, described, stats = pcall(function()
				local values = calcLib.buildSkillInstanceStats({ level = 1, quality = 0 }, effect, set, false)
				for stat in pairs(values) do
					local map = set.statMap and set.statMap[stat]
					if map and #map > 0 then silent = true end
				end
				return data.describeStats(values, set.statDescriptionScope)
			end)
			for _, line in ipairs(ok and type(described) == "table" and described or {}) do
				if stats and stats[line] and not (set.statMap and set.statMap[stats[line]]) then
					lines[#lines + 1] = plain(line):gsub("\n", " ")
				else
					calculated = true
				end
			end
		end
	end
	if #lines == 0 or (silent and not calculated) then return nil end
	return lines, not calculated or nil
end

local configList
local function configOptions()
	if not configList then configList = require("Modules.ConfigOptions") end
	return configList
end

local configSwitchCache
local function configSwitches()
	if configSwitchCache then return configSwitchCache end
	local sw = { player = {}, enemy = {}, mult = {} }
	local function addKeys(tbl, raw, entry)
		if type(raw) == "string" then
			if not tbl[raw] then tbl[raw] = entry end
		elseif type(raw) == "table" then
			for _, k in ipairs(raw) do
				if type(k) == "string" and not tbl[k] then tbl[k] = entry end
			end
		end
	end
	local function makeProbe(target)
		return {
			NewMod = function(_, name, mtype, val, source, ...)
				target[#target + 1] = { name = name, mtype = mtype, val = val, source = source, tags = { ... } }
			end,
			AddMod = function(_, mod)
				if type(mod) == "table" and mod.name then
					target[#target + 1] = { name = mod.name, mtype = mod.type, val = mod.value, source = mod.source, tags = mod }
				end
			end,
		}
	end
	local okOpts, opts = pcall(configOptions)
	for _, o in ipairs(okOpts and type(opts) == "table" and opts or {}) do
		local label = plain(o.label or o.var or ""):gsub("%?$", ""):gsub("^%s+", ""):gsub("%s+$", "")
		local entry = { var = o.var, label = label ~= "" and label or tostring(o.var or ""), type = o.type }
		if o.ifCond then addKeys(sw.player, o.ifCond, entry) end
		if o.ifEnemyCond then addKeys(sw.enemy, o.ifEnemyCond, entry) end
		if o.ifMult then addKeys(sw.mult, o.ifMult, entry) end
		if o.type == "check" and type(o.apply) == "function" then
			local pMods, eMods = {}, {}
			local okApply = pcall(o.apply, true, makeProbe(pMods), makeProbe(eMods), {})
			if okApply then
				for _, m in ipairs(pMods) do
					local cond = type(m.name) == "string" and m.name:match("^Condition:(.+)$")
					if cond then
						local e = sw.player[cond] or { var = o.var, label = entry.label, type = o.type }
						e.applyMods = e.applyMods or {}
						e.applyMods[#e.applyMods + 1] = m
						sw.player[cond] = e
					end
				end
				for _, m in ipairs(eMods) do
					local cond = type(m.name) == "string" and m.name:match("^Condition:(.+)$")
					if cond then
						local e = sw.enemy[cond] or { var = o.var, label = entry.label, type = o.type }
						e.applyMods = e.applyMods or {}
						e.applyMods[#e.applyMods + 1] = m
						sw.enemy[cond] = e
					end
				end
			end
		end
	end
	configSwitchCache = sw
	return sw
end

local function collectGemMods(gemData)
	local mods = {}
	local function addMod(m)
		if type(m) ~= "table" then return end
		mods[#mods + 1] = m
		if m.type == "LIST" and type(m.value) == "table" and type(m.value.mod) == "table" then
			mods[#mods + 1] = m.value.mod
		end
	end
	for _, effect in ipairs(gemData and gemData.grantedEffectList or {}) do
		if effect.support then
			for _, m in ipairs(effect.baseMods or {}) do addMod(m) end
			for _, set in ipairs(effect.statSets or {}) do
				for _, m in ipairs(set.baseMods or {}) do addMod(m) end
				for _, list in pairs(set.statMap or {}) do
					if type(list) == "table" then
						for _, m in ipairs(list) do addMod(m) end
					end
				end
			end
		end
	end
	return mods
end

local function condIsActive(actorModDB, varName)
	if not actorModDB or not varName then return false end
	if actorModDB.conditions and actorModDB.conditions[varName] then return true end
	local ok, val = pcall(function() return actorModDB:Flag(nil, "Condition:" .. varName) end)
	return ok and val == true
end

local function missingConditions(gemMods, env, baseOut)
	local sw = configSwitches()
	local missing, seen = {}, {}
	local pDB = env and env.player and env.player.modDB
	local eDB = env and env.enemy and env.enemy.modDB
	local pOut = (env and env.player and env.player.output) or baseOut or {}
	local function push(kind, name, info, extra)
		local key = kind .. ":" .. tostring(name)
		if seen[key] then return end
		seen[key] = true
		local item = {
			kind = kind,
			name = name,
			label = (info and info.label) or name,
			var = info and info.var or nil,
			applyMods = info and info.applyMods or nil,
		}
		if extra then
			for k, v in pairs(extra) do item[k] = v end
		end
		missing[#missing + 1] = item
	end
	local function checkRage()
		local curRage = 0
		if pDB then
			local okR, v = pcall(function() return pDB:Sum("BASE", nil, "Multiplier:RageStack") end)
			if okR and type(v) == "number" then curRage = v end
		end
		if pOut.Rage and type(pOut.Rage) == "number" and pOut.Rage > curRage then curRage = pOut.Rage end
		local maxRage = tonumber(pOut.MaximumRage) or 30
		if maxRage > 0 and curRage < maxRage then
			push("rage", "Rage", { label = string.format("Rage (%d/%d)", math.floor(curRage), math.floor(maxRage)), var = "multiplierRage" }, { target = maxRage })
		end
	end
	local function checkCond(kind, varName)
		if not varName or type(varName) ~= "string" then return end
		local db = (kind == "enemy") and eDB or pDB
		local info = sw[kind] and sw[kind][varName]
		if info and not condIsActive(db, varName) then
			push(kind, varName, info)
		end
	end
	for _, m in ipairs(gemMods or {}) do
		local mName = tostring(m.name or "")
		if mName:find("MaximumRage", 1, true) or mName:find("RageEffect", 1, true) or mName:find("Multiplier:Rage", 1, true) then
			checkRage()
		end
		for i = 1, #m do
			local tag = m[i]
			if type(tag) == "table" and not tag.neg then
				if tag.type == "Condition" then
					local kind = (tag.actor == "enemy") and "enemy" or "player"
					if tag.var then checkCond(kind, tag.var) end
					for _, v in ipairs(tag.varList or {}) do checkCond(kind, v) end
				elseif tag.type == "ActorCondition" then
					local kind = (tag.actor == "enemy") and "enemy" or "player"
					if tag.var then checkCond(kind, tag.var) end
					for _, v in ipairs(tag.varList or {}) do checkCond(kind, v) end
				elseif tag.type == "Multiplier" or tag.type == "MultiplierThreshold" then
					local v = tag.var
					if v == "Rage" or v == "RageStack" then
						checkRage()
					elseif v and sw.mult[v] and pDB then
						local okM, mv = pcall(function() return pDB:Sum("BASE", nil, "Multiplier:" .. v) end)
						if not okM or num(mv) == 0 then
							push("mult", v, sw.mult[v])
						end
					end
				end
			end
		end
	end
	return missing
end

local function isConditionalSupportDesc(desc)
	local d = tostring(desc or ""):lower()
	return (d:find("consum", 1, true) ~= nil and (d:find("charge", 1, true) ~= nil or d:find("rage", 1, true) ~= nil))
		or d:find("mana flask", 1, true) ~= nil
		or d:find("runic ward", 1, true) ~= nil
		or d:find("how close", 1, true) ~= nil
		or d:find("if you ", 1, true) ~= nil
		or d:find("can only be used after", 1, true) ~= nil
		or d:find("cannot be used until", 1, true) ~= nil
end

local function isMisfitSupportDesc(desc, gemTags, skillName, skillTags, socketedText)
	local d = tostring(desc or ""):lower()
	local gt = tostring(gemTags or ""):lower()
	local st = tostring(skillTags or ""):lower()
	local sk = tostring(skillName or ""):lower()
	local sock = tostring(socketedText or ""):lower()
	if d:find("cannot be used until", 1, true) or d:find("can only be used after", 1, true) then
		return true
	end
	if not sock:find("combo", 1, true) and d:find("combo", 1, true) then
		return true
	end
	local hasFire = st:find("fire", 1, true) ~= nil
	if not hasFire and (gt:find("fire", 1, true) or gt:find("ignite", 1, true) or d:find("ignit", 1, true)) then
		return true
	end
	local freezes = (st:find("cold", 1, true) ~= nil and not sk:find("herald of ice", 1, true))
		or sock:find("freez", 1, true) ~= nil or sock:find("ice bite", 1, true) ~= nil
	if freezes and (d:find("cannot build up freeze", 1, true) or d:find("cannot inflict freeze", 1, true)
		or d:find("unable to inflict elemental ailments", 1, true) or d:find("cannot inflict elemental ailments", 1, true)) then
		return true
	end
	return false
end

local function cloneModList(src)
	local c = new("ModList"):ModList()
	if src and c.AddList then
		c:AddList(src)
	elseif src then
		for i, m in ipairs(src) do c[i] = m end
	end
	return c
end

local function injectMissingIntoConfig(missing)
	local cfg = build.configTab
	local origP, origE = cfg.modList, cfg.enemyModList
	local cloneP, cloneE = cloneModList(origP), cloneModList(origE)
	for _, m in ipairs(missing or {}) do
		if m.kind == "rage" then
			cloneP:NewMod("Condition:CanGainRage", "FLAG", true, "Config")
			cloneP:NewMod("Multiplier:RageStack", "BASE", m.target or 30, "Config", { type = "IgnoreCond" }, { type = "Condition", var = "Combat" }, { type = "Condition", var = "CanGainRage" })
		elseif m.kind == "mult" then
			cloneP:NewMod("Multiplier:" .. m.name, "BASE", 1, "Config")
		elseif m.kind == "enemy" then
			if m.applyMods and #m.applyMods > 0 then
				for _, am in ipairs(m.applyMods) do
					cloneE:NewMod(am.name, am.mtype or "FLAG", am.val ~= nil and am.val or true, "Config", { type = "Condition", var = "Effective" })
				end
			else
				cloneE:NewMod("Condition:" .. m.name, "FLAG", true, "Config", { type = "Condition", var = "Effective" })
			end
		else
			if m.applyMods and #m.applyMods > 0 then
				for _, am in ipairs(m.applyMods) do
					cloneP:NewMod(am.name, am.mtype or "FLAG", am.val ~= nil and am.val or true, "Config")
				end
			else
				cloneP:NewMod("Condition:" .. m.name, "FLAG", true, "Config")
			end
		end
	end
	cfg.modList = cloneP
	cfg.enemyModList = cloneE
	return function()
		cfg.modList = origP
		cfg.enemyModList = origE
	end
end

local function isWearable(st, base)
	local okStr = st.Str >= st.ReqStr or base.Str < base.ReqStr
	local okDex = st.Dex >= st.ReqDex or base.Dex < base.ReqDex
	local okInt = st.Int >= st.ReqInt or base.Int < base.ReqInt
	local okSpirit = st.spirit_unreserved >= 0 or base.spirit_unreserved < 0
	return okStr and okDex and okInt and okSpirit
end

-- Every support PoB says can support the skill, swapped into its socket group in place of the weakest support
-- (or of the support from the same family), measured on that skill.
function M.supports(args)
	-- The socket group sharing the most gems with the one asked for. PoB renames some gems and marks some groups'
	-- source differently as it loads them, so the skill's name and source only rank the matches.
	local wanted, index, group, best, holdsSkill = {}, nil, nil, 0, false
	for _, name in ipairs(args.gems) do wanted[name] = true end
	for i, g in ipairs(build.skillsTab.socketGroupList) do
		local shared, holds = 0, false
		for _, gem in ipairs(g.gemList) do
			if wanted[gem.nameSpec] then shared = shared + 1 end
			holds = holds or gem.nameSpec == args.skill
		end
		local score = shared * 4 + (holds and 1000 or 0) + ((g.source or "") == (args.source or "") and 2 or 0)
			+ (#g.gemList == #args.gems and 1 or 0)
		if shared > 0 and score > best then index, group, best, holdsSkill = i, g, score, holds end
	end
	if not group then error("Path of Building has no socket group with those gems") end
	local origMainSocketGroup = build.mainSocketGroup
	local origMainActiveSkill = group.mainActiveSkill
	local original = group.gemList
	local function restore()
		group.gemList = original
		group.mainActiveSkill = origMainActiveSkill
		build.skillsTab:ProcessSocketGroup(group)
		build.mainSocketGroup = origMainSocketGroup
		build.calcsTab:BuildOutput()
	end
	local ok, result = pcall(function()
		build.mainSocketGroup = index
		build.calcsTab:BuildOutput()
		for i, s in ipairs(group.displaySkillList or {}) do
			if s.activeEffect.grantedEffect.name == args.skill then group.mainActiveSkill = i end
		end
		local function measure(gemList)
			group.gemList = gemList
			build.skillsTab:ProcessSocketGroup(group)
			-- not CalcsTab:GetMiscCalculator, which hands back the one cached at the last full build
			local _, out = build.calcsTab.calcs.getMiscCalculator(build)
			return numbers(out)
		end
		local function without(skip, extra, baseList)
			local list = {}
			for _, gem in ipairs(baseList or original) do
				if gem ~= skip then list[#list + 1] = gem end
			end
			if extra then list[#list + 1] = extra end
			return list
		end
		local base = measure(original)
		local env = build.calcsTab.calcs.initEnv(build, "CALCULATOR")
		local active = env.player.mainSkill
		if holdsSkill and active.activeEffect.grantedEffect.name ~= args.skill then error("Path of Building could not select " .. tostring(args.skill)) end

		local supports, weakest = {}, nil
		for _, gem in ipairs(original) do
			local effect = gem.gemData and gem.gemData.grantedEffect
			if gem.enabled and effect and effect.support then
				local lost = base.dps - measure(without(gem)).dps
				local share = base.dps > 0 and (lost / base.dps) or 0
				local ncLines, ncAll = notCalculated(gem.gemData)
				local missing = missingConditions(collectGemMods(gem.gemData), env, env.player and env.player.output)
				local condOff, dpsIfMet
				if #missing > 0 then
					condOff = {}
					for _, m in ipairs(missing) do condOff[#condOff + 1] = m.label end
					local restoreCfg = injectMissingIntoConfig(missing)
					local okCond, withCond, withoutCond = pcall(function()
						return measure(original), measure(without(gem))
					end)
					restoreCfg()
					if okCond and withCond and withoutCond and withCond.dps > 0 then
						dpsIfMet = math.floor(((withCond.dps - withoutCond.dps) / withCond.dps * 100) * 10 + 0.5) / 10
					end
				end
				local isUtility = (not ncAll) and (condOff == nil) and (math.abs(share) < 0.005)
				local locked = ncAll or (condOff ~= nil and #condOff > 0) or isUtility
				local entry = {
					gem = gem,
					effect = effect,
					lost = lost,
					share = share,
					not_calculated = ncLines,
					nothing_calculated = ncAll,
					condition_off = condOff,
					dps_percent_if_met = dpsIfMet,
					utility = isUtility or nil,
					locked = locked,
				}
				supports[#supports + 1] = entry
				-- Lock utility, condition_off, and nothing_calculated sockets from automatic replacement.
				if not locked and (not weakest or lost < weakest.lost) then weakest = entry end
			end
		end

		local usedLineage = {}
		for _, g in ipairs(build.skillsTab.socketGroupList) do
			if g ~= group then
				for _, gem in ipairs(g.gemList) do usedLineage[gem.nameSpec] = true end
			end
		end

		local skillName = active.activeEffect.grantedEffect.name
		local skillTags = active.activeEffect.gemData and active.activeEffect.gemData.tagString or ""
		local sockTextParts = {}
		for _, s in ipairs(supports) do
			sockTextParts[#sockTextParts + 1] = tostring(s.gem.nameSpec or "") .. " " .. tostring(s.effect.description or "")
		end
		local socketedText = table.concat(sockTextParts, " ")

		local found, steadyPool, onlyCond = {}, {}, {}
		for _, gemData in pairs(data.gems) do
			local effect = gemData.grantedEffect
			if effect and effect.support and not gemData.name:find("DNT", 1, true) and calcLib.canGrantedEffectSupportActiveSkill(effect, active)
				and not (effect.isLineage and usedLineage[gemData.name]) then
				local replaced, socketed = weakest, false
				for _, s in ipairs(supports) do
					if s.effect == effect then socketed = true
					elseif sharesFamily(s.effect, effect) then replaced = s end
				end
				if not socketed and replaced and not replaced.locked then
					local gem = { nameSpec = gemData.name, level = gemData.naturalMaxLevel or 1, quality = 0, count = 1,
						enabled = true, enableGlobal1 = true, enableGlobal2 = true }
					local ncLines, ncAll = notCalculated(gemData)
					local candMissing = missingConditions(collectGemMods(gemData), env, env.player and env.player.output)
					local candCondNames
					if #candMissing > 0 then
						candCondNames = {}
						for _, m in ipairs(candMissing) do candCondNames[#candCondNames + 1] = m.label end
					end
					local isCond = (candCondNames ~= nil and #candCondNames > 0) or isConditionalSupportDesc(effect.description)
					local isMisfit = isMisfitSupportDesc(effect.description, gemData.tagString, skillName, skillTags, socketedText)
					local st = measure(without(replaced.gem, gem))
					local deltaPct = base.dps > 0 and ((st.dps - base.dps) / base.dps * 100) or 0
					found[#found + 1] = { name = gemData.name, replaces = replaced.gem.nameSpec,
						stats = st, lineage = effect.isLineage or false,
						description = effect.description, tags = gemData.tagString,
						not_calculated = ncLines, nothing_calculated = ncAll }
					if isCond and not isMisfit and deltaPct > 0.1 then
						onlyCond[#onlyCond + 1] = {
							name = gemData.name,
							replaces = replaced.gem.nameSpec,
							dps_delta_pct = math.floor(deltaPct * 10 + 0.5) / 10,
							conditions = candCondNames,
						}
					elseif not isCond and not isMisfit and not ncAll and deltaPct > 0 then
						steadyPool[#steadyPool + 1] = {
							gemData = gemData,
							effect = effect,
							deltaPct = deltaPct,
							lineage = effect.isLineage or false,
						}
					end
				elseif not socketed and not weakest then
					-- All sockets are locked: still report candidates with replaces=nil so callers see options without auto-replacing locked sockets.
					local ncLines, ncAll = notCalculated(gemData)
					found[#found + 1] = { name = gemData.name, replaces = nil,
						stats = base, lineage = effect.isLineage or false,
						description = effect.description, tags = gemData.tagString,
						not_calculated = ncLines, nothing_calculated = ncAll }
				end
			end
		end

		table.sort(onlyCond, function(a, b) return a.dps_delta_pct > b.dps_delta_pct end)
		while #onlyCond > 10 do onlyCond[#onlyCond] = nil end

		-- Bounded sequential greedy multi-swap pass across remaining open (unlocked) sockets.
		local swaps, afterAllSwaps
		if args.variants ~= false then
			local openSockets = {}
			for _, s in ipairs(supports) do
				if not s.locked then openSockets[#openSockets + 1] = s end
			end
			table.sort(openSockets, function(a, b) return a.lost < b.lost end)
			table.sort(steadyPool, function(a, b) return a.deltaPct > b.deltaPct end)
			local poolLimit = math.min(#steadyPool, 25)
			if #openSockets > 0 and poolLimit > 0 then
				local curGems = {}
				for i, g in ipairs(original) do curGems[i] = g end
				local curStats = base
				local curDps = base.dps
				local t0 = os.clock()
				local maxRounds = math.min(#openSockets, tonumber(args.maxSwaps) or #openSockets)
				swaps = {}
				for _ = 1, maxRounds do
					if os.clock() - t0 > 6.0 then break end
					local bestSwap
					for openIdx, sock in ipairs(openSockets) do
						if os.clock() - t0 > 6.0 then break end
						for pIdx = 1, poolLimit do
							local cand = steadyPool[pIdx]
							-- Enforce uniqueness & family rules across current gem list
							local conflict = false
							for _, g in ipairs(curGems) do
								local ge = g.gemData and g.gemData.grantedEffect
								if ge and ge.support and g ~= sock.gem then
									if ge == cand.effect or sharesFamily(ge, cand.effect) then
										conflict = true; break
									end
								end
							end
							if not conflict and not (cand.lineage and usedLineage[cand.gemData.name]) then
								local newGem = {
									nameSpec = cand.gemData.name,
									level = cand.gemData.naturalMaxLevel or 1,
									quality = 0,
									count = 1,
									enabled = true,
									enableGlobal1 = true,
									enableGlobal2 = true,
									gemData = cand.gemData,
								}
								local trial = without(sock.gem, newGem, curGems)
								local st = measure(trial)
								if isWearable(st, base) and st.dps > curDps * 1.005 then
									if not bestSwap or st.dps > bestSwap.stats.dps then
										bestSwap = {
											openIdx = openIdx,
											sock = sock,
											cand = cand,
											gem = newGem,
											trial = trial,
											stats = st,
										}
									end
								end
							end
						end
					end
					if not bestSwap then break end
					local dpsBefore = curDps
					local dpsDeltaPct = dpsBefore > 0 and ((bestSwap.stats.dps - dpsBefore) / dpsBefore * 100) or 0
					local ehpDeltaPct = curStats.ehp > 0 and ((bestSwap.stats.ehp - curStats.ehp) / curStats.ehp * 100) or 0
					swaps[#swaps + 1] = {
						from = bestSwap.sock.gem.nameSpec,
						to = bestSwap.cand.gemData.name,
						dps_before = dpsBefore,
						dps_after = bestSwap.stats.dps,
						dps_delta_pct = math.floor(dpsDeltaPct * 10 + 0.5) / 10,
						ehp_delta_pct = math.floor(ehpDeltaPct * 10 + 0.5) / 10,
					}
					if bestSwap.cand.lineage then usedLineage[bestSwap.cand.gemData.name] = true end
					curGems = bestSwap.trial
					curStats = bestSwap.stats
					curDps = bestSwap.stats.dps
					table.remove(openSockets, bestSwap.openIdx)
				end
				if #swaps > 0 then
					afterAllSwaps = curStats
				else
					swaps = nil
				end
			end
		end

		local current = {}
		for _, s in ipairs(supports) do
			current[#current + 1] = {
				name = s.gem.nameSpec,
				dps_without = base.dps - s.lost,
				not_calculated = s.not_calculated,
				nothing_calculated = s.nothing_calculated,
				condition_off = s.condition_off,
				dps_percent_if_met = s.dps_percent_if_met,
				utility = s.utility,
			}
		end
		return {
			base = base,
			candidates = found,
			current = current,
			skill = active.activeEffect.grantedEffect.name,
			skill_tags = active.activeEffect.gemData and active.activeEffect.gemData.tagString or nil,
			swaps = swaps,
			after_all_swaps = afterAllSwaps,
			only_under_a_condition = (#onlyCond > 0) and onlyCond or nil,
		}
	end)
	local okRestore = pcall(restore)
	if not okRestore then loadedKey = nil end
	if not ok then error(result, 0) end
	return result
end

-- ---- canonical character / what-if ops (ported from feat/pob-calc) ----
-- Every stat read back from PoB for a what-if result. Names are PoB's own output names.
M.STATS = {
	"FullDPS", "CombinedDPS", "TotalDPS", "TotalDotDPS", "AverageHit", "Speed", "HitChance", "CritChance", "CritMultiplier",
	"Life", "LifeUnreserved", "EnergyShield", "Mana", "ManaUnreserved", "Spirit", "SpiritUnreserved",
	"Armour", "Evasion", "EvadeChance", "BlockChance", "SpellBlockChance", "TotalEHP",
	"PhysicalMaximumHitTaken", "FireMaximumHitTaken", "ColdMaximumHitTaken", "LightningMaximumHitTaken", "ChaosMaximumHitTaken",
	"FireResist", "ColdResist", "LightningResist", "ChaosResist",
	"FireResistOverCap", "ColdResistOverCap", "LightningResistOverCap", "ChaosResistOverCap",
	"LifeRegenRecovery", "EnergyShieldRegenRecovery", "ManaRegenRecovery", "ManaCost", "ManaPerSecondCost",
	"LifeCost", "LifePerSecondCost", "LifeLeechGainRate", "LifeLeechGainPerHit", "ManaLeechGainRate",
	"MovementSpeedMod", "Str", "Dex", "Int", "ReqStr", "ReqDex", "ReqInt",
}

local function optnum(v) if type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge then return v end return nil end

function M.readStats(o, includeBuildMeta)
	local s = {}
	for _, k in ipairs(M.STATS) do s[k] = optnum(o[k]) end
	if o.Minion then s.MinionDPS = optnum(o.Minion.CombinedDPS) end
	-- PoB's FullDPS needs skills ticked "include in full DPS"; without it use what PoB's own trade sort uses.
	local useFullDPS = s.FullDPS ~= nil and s.FullDPS > 0
	if not useFullDPS then s.FullDPS = (optnum(o.CombinedDPS) or 0) + (s.MinionDPS or 0) end
	if includeBuildMeta then
		local ignored = ignoredResists(build, o)
		if #ignored > 0 then s.ignored_resists = ignored end
		local noBarrage = dpsNoBarrage(build, useFullDPS)
		if noBarrage ~= nil then s.dps_without_barrage = noBarrage end
	end
	return s
end

local function output() return build.calcsTab.mainOutput end

local function itemInfo(item)
	if not item then return nil end
	return { name = item.name, base = item.baseName, rarity = item.rarity, type = item.type, text = item:BuildRaw(),
		levelReq = item.requirements and item.requirements.level or nil, corrupted = item.corrupted or false }
end

local function buildWarnings()
	local out = {}
	local w = build.controls and build.controls.warnings and build.controls.warnings.lines or {}
	for _, line in pairs(w) do if type(line) == "string" then out[#out + 1] = (line:gsub("%^x%x%x%x%x%x%x", ""):gsub("%^%d", "")) end end
	for _, d in ipairs(loadedDroppedItems or {}) do
		out[#out + 1] = string.format("Equipped item dropped silently during load: slot '%s' referenced itemId=%d which is missing from build.itemsTab.items", tostring(d.slot), d.item_id)
	end
	return out
end

local function gemInfo(g)
	local ge = g.gemData and g.gemData.grantedEffect
	return { name = g.nameSpec, level = g.level, quality = g.quality, enabled = g.enabled ~= false,
		support = ge and ge.support or false, known = g.gemData ~= nil }
end

-- Only options set away from their defaults: those are the assumptions the numbers rest on.
local function configDiff()
	local out, defaults = {}, build.configTab.defaultState or {}
	local labels = {}
	for _, o in ipairs(configOptions()) do if o.var then labels[o.var] = plain(o.label) end end
	for k, v in pairs(build.configTab.input or {}) do
		if type(v) ~= "table" and defaults[k] ~= v and not (defaults[k] == nil and (v == false or v == 0 or v == "")) then
			out[#out + 1] = { key = k, value = v, label = labels[k] }
		end
	end
	table.sort(out, function(a, b) return a.key < b.key end)
	return out
end

-- Everything PoB knows about the build, in the words PoB uses.
function M.summary()
	local o = output()
	local slots = {}
	for _, slot in ipairs(build.itemsTab.orderedSlots or {}) do
		local item = build.itemsTab.items[slot.selItemId]
		if item then slots[#slots + 1] = { slot = slot.slotName, item = itemInfo(item) } end
	end
	local skills = {}
	for i, g in ipairs(build.skillsTab.socketGroupList) do
		local gems = {}
		for _, gem in ipairs(g.gemList or {}) do gems[#gems + 1] = gemInfo(gem) end
		skills[#skills + 1] = { index = i, label = g.displayLabel or g.label, slot = g.slot, enabled = g.enabled ~= false,
			main = (i == build.mainSocketGroup), gems = gems }
	end
	local spec = build.spec
	local notables, keystones, ascendancy, points = {}, {}, {}, 0
	for _, node in pairs(spec.allocNodes) do
		if node.type == "Keystone" then keystones[#keystones + 1] = node.dn
		elseif node.ascendancyName then if node.type ~= "AscendClassStart" then ascendancy[#ascendancy + 1] = node.dn end
		elseif node.type == "Notable" then notables[#notables + 1] = node.dn end
		if node.type ~= "ClassStart" and node.type ~= "AscendClassStart" and not node.ascendancyName then points = points + 1 end
	end
	table.sort(notables); table.sort(keystones); table.sort(ascendancy)
	local mainSkill = build.calcsTab.mainEnv and build.calcsTab.mainEnv.player.mainSkill
	return {
		className = spec.curClassName, ascendancy = spec.curAscendClassName, level = build.characterLevel,
		mainSkill = mainSkill and mainSkill.activeEffect and mainSkill.activeEffect.grantedEffect.name or nil,
		stats = M.readStats(o, true), items = slots, skills = skills,
		passives = { points = points, notables = notables, keystones = keystones, ascendancy = ascendancy },
		config = configDiff(), warnings = buildWarnings(),
		dropped_items = (#loadedDroppedItems > 0) and loadedDroppedItems or nil,
	}
end

-- Finds passive nodes by id or by name (the first unallocated or allocated match, as asked).
-- When fallbackAny is true, falls back to matching any allocation state if no match exists in wantAlloc,
-- so callers can detect already-allocated nodes by name instead of reporting "no passive named ...".
local function findNodes(list, wantAlloc, fallbackAny)
	local out, missing = {}, {}
	for _, ref in ipairs(list or {}) do
		local node = build.spec.nodes[tonumber(ref) or -1]
		if not node then
			local lower = tostring(ref):lower()
			for _, n in pairs(build.spec.nodes) do
				if n.dn and n.dn:lower() == lower and (wantAlloc == nil or (n.alloc and true or false) == wantAlloc)
					and (not node or (n.pathDist or 1000) < (node.pathDist or 1000)) then node = n end
			end
			if not node and fallbackAny and wantAlloc ~= nil then
				for _, n in pairs(build.spec.nodes) do
					if n.dn and n.dn:lower() == lower
						and (not node or (n.pathDist or 1000) < (node.pathDist or 1000)) then node = n end
				end
			end
		end
		if node then out[#out + 1] = node else missing[#missing + 1] = tostring(ref) end
	end
	return out, missing
end

local function weaponSetLabel(mode)
	if mode == 1 then return "Weapon Set 1" end
	if mode == 2 then return "Weapon Set 2" end
	if mode == 3 then return "Weapon Set 3" end
	return "global points (weapon_set=0)"
end

local function isGlobalOnlyNode(node)
	return node.type == "Keystone"
		or node.type == "Socket"
		or node.containJewelSocket
		or (node.ascendancyName ~= nil and not node.isOnlyWeaponSet)
end

local function newItem(text)
	local ok, item = pcall(function() return new("Item"):Item(text) end)
	if not ok or not item or not item.base then return nil, "Path of Building doesn't recognise this item's base type" end
	return item
end

local function findGroup(ref)
	local list = build.skillsTab.socketGroupList
	if tonumber(ref) then return list[tonumber(ref)] end
	if ref == nil then return list[build.mainSocketGroup] end
	local lower = tostring(ref):lower()
	for _, g in ipairs(list) do
		if (g.displayLabel or g.label or ""):lower():find(lower, 1, true) then return g end
		for _, gem in ipairs(g.gemList or {}) do if (gem.nameSpec or ""):lower() == lower then return g end end
	end
	for _, g in ipairs(list) do -- then a gem name substring
		for _, gem in ipairs(g.gemList or {}) do if (gem.nameSpec or ""):lower():find(lower, 1, true) then return g end end
	end
	return nil
end

-- Changes the live build for one change. Returns nil or an error.
mutate = function(ch)
	if ch.kind == "gem" then
		local g = findGroup(ch.group)
		if not g then return "no skill group matches " .. tostring(ch.group) end
		local gems = g.gemList
		local idx
		for i, gem in ipairs(gems) do if ch.gem and (gem.nameSpec or ""):lower() == ch.gem:lower() then idx = i end end
		if ch.op == "add" then
			gems[#gems + 1] = { nameSpec = ch.with or ch.gem, level = ch.level or 20, quality = ch.quality or 0, enabled = true, enableGlobal1 = true, enableGlobal2 = true, count = 1 }
		elseif not idx then return "the skill group has no gem named " .. tostring(ch.gem)
		elseif ch.op == "remove" then table.remove(gems, idx)
		elseif ch.op == "replace" then
			local old = gems[idx]
			gems[idx] = { nameSpec = ch.with, level = ch.level or old.level, quality = ch.quality or old.quality, enabled = true, enableGlobal1 = true, enableGlobal2 = true, count = 1 }
		elseif ch.op == "set" then
			if ch.level then gems[idx].level = ch.level end
			if ch.quality then gems[idx].quality = ch.quality end
			if ch.enabled ~= nil then gems[idx].enabled = ch.enabled end
		else return "unknown gem change " .. tostring(ch.op) end
		build.skillsTab:ProcessSocketGroup(g)
		for _, gem in ipairs(g.gemList) do
			if not gem.gemData then return "Path of Building doesn't know the gem " .. tostring(gem.nameSpec) end
		end
	elseif ch.kind == "config" then
		build.configTab.input[ch.key] = ch.value
		build.configTab:BuildModList()
	elseif ch.kind == "mainSkill" then
		local g = findGroup(ch.group)
		if not g then return "no skill group matches " .. tostring(ch.group) end
		for i, x in ipairs(build.skillsTab.socketGroupList) do if x == g then build.mainSocketGroup = i end end
	elseif ch.kind == "item" then
		local item, err = newItem(ch.text)
		if not item then return err end
		build.itemsTab:AddItem(item, true)
		local slot = build.itemsTab.slots[ch.slot]
		if not slot then return "no slot named " .. tostring(ch.slot) end
		slot:SetSelItemId(item.id)
	elseif ch.kind == "nodes" then
		local wantMode = 0
		if ch.weaponSet ~= nil then
			if type(ch.weaponSet) ~= "number" or (ch.weaponSet ~= 0 and ch.weaponSet ~= 1 and ch.weaponSet ~= 2 and ch.weaponSet ~= 3) then
				return "invalid weaponSet " .. tostring(ch.weaponSet) .. " (expected 0, 1, 2, or 3)"
			end
			wantMode = ch.weaponSet
		end
		local add, m1 = findNodes(ch.add, false, true)
		local remove, m2 = findNodes(ch.remove, true)
		if #m1 + #m2 > 0 then
			local missing = {}
			for _, x in ipairs(m1) do missing[#missing + 1] = x end
			for _, x in ipairs(m2) do missing[#missing + 1] = x end
			return "no passive named " .. table.concat(missing, ", ")
		end
		if #add > 0 then
			for _, n in ipairs(add) do
				if n.alloc then
					local curMode = n.allocMode or 0
					if curMode ~= wantMode then
						return string.format(
							"passive '%s' (%d) is already allocated in %s; unallocate it first before allocating in %s",
							n.dn or tostring(n.id), n.id, weaponSetLabel(curMode), weaponSetLabel(wantMode)
						)
					end
				else
					if wantMode > 0 and isGlobalOnlyNode(n) then
						return string.format(
							"passive '%s' (%d) cannot be allocated with %s (Keystones, Jewel Sockets, and standard Ascendancy nodes require global points)",
							n.dn or tostring(n.id), n.id, weaponSetLabel(wantMode)
						)
					end
					if wantMode == 0 and n.isOnlyWeaponSet then
						return string.format(
							"passive '%s' (%d) can only be allocated with Weapon Set 1, 2, or 3 (set weapon_set to 1, 2, or 3)",
							n.dn or tostring(n.id), n.id
						)
					end
				end
			end
			local prevMode = build.spec.allocMode
			local ok, allocErr = pcall(function()
				build.spec.allocMode = wantMode
				for _, n in ipairs(add) do
					if not n.alloc then
						build.spec:AllocNode(n)
						if not n.alloc then
							return string.format(
								"could not allocate passive '%s' (%d) in %s: no valid path in that allocation mode (cannot path through the other weapon set or an unallocated Keystone/Jewel Socket)",
								n.dn or tostring(n.id), n.id, weaponSetLabel(wantMode)
							)
						end
						if wantMode > 0 and (n.allocMode or 0) ~= wantMode then
							return string.format(
								"passive '%s' (%d) cannot be allocated with %s (Path of Building requires global points)",
								n.dn or tostring(n.id), n.id, weaponSetLabel(wantMode)
							)
						end
					elseif (n.allocMode or 0) ~= wantMode then
						return string.format(
							"passive '%s' (%d) is already allocated in %s; unallocate it first before allocating in %s",
							n.dn or tostring(n.id), n.id, weaponSetLabel(n.allocMode or 0), weaponSetLabel(wantMode)
						)
					end
				end
				return nil
			end)
			build.spec.allocMode = prevMode
			if not ok then error(allocErr, 0) end
			if allocErr then return allocErr end
		end
		for _, n in ipairs(remove) do if n.alloc then build.spec:DeallocNode(n) end end
		build.spec:BuildAllDependsAndPaths()
	elseif ch.kind == "level" then
		build.characterLevel = ch.value
		build.characterLevelAutoMode = false
	else
		return "unknown change " .. tostring(ch.kind)
	end
	build.buildFlag = true
	return nil
end

-- DPS of every enabled skill group that has an active skill, by making each one the main skill in turn.
local function skillDps()
	local out, main = {}, build.mainSocketGroup
	for i, g in ipairs(build.skillsTab.socketGroupList) do
		local active
		for _, gem in ipairs(g.gemList or {}) do
			if gem.enabled ~= false and gem.gemData and gem.gemData.grantedEffect and not gem.gemData.grantedEffect.support then active = active or gem.nameSpec end
		end
		if g.enabled ~= false and active then
			build.mainSocketGroup = i; build.buildFlag = true; runCallback("OnFrame")
			local st = M.readStats(output())
			out[#out + 1] = { index = i, label = g.displayLabel or g.label or active, skill = active, main = (i == main), CombinedDPS = st.CombinedDPS, TotalDPS = st.TotalDPS, TotalDotDPS = st.TotalDotDPS, Speed = st.Speed }
		end
	end
	build.mainSocketGroup = main; build.buildFlag = true; runCallback("OnFrame")
	return out
end

-- Every stat plus per-skill DPS, then the same after all of args.changes are applied together to the loaded build.
-- The build is left changed, so the next request reloads it.
function M.whatif(args)
	loadedKey = nil
	local function mainSkillName()
		local ms = build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.player and build.calcsTab.mainEnv.player.mainSkill
		return ms and ms.activeEffect and ms.activeEffect.grantedEffect and ms.activeEffect.grantedEffect.name or nil
	end
	local function groupLabel(idx)
		local g = build.skillsTab and build.skillsTab.socketGroupList and build.skillsTab.socketGroupList[idx]
		return g and (g.displayLabel or g.label) or "main skill"
	end

	local explicitMainSkill = args.mainSkill ~= nil and args.mainSkill ~= ""
	if explicitMainSkill then
		local g = findGroup(args.mainSkill)
		if not g then error("no skill group matches " .. tostring(args.mainSkill), 0) end
		for i, x in ipairs(build.skillsTab.socketGroupList) do
			if x == g then build.mainSocketGroup = i; break end
		end
		build.buildFlag = true
		runCallback("OnFrame")
	end

	local ALT_WEAPON_SLOTS = {
		[2] = { "Weapon 1 Swap", "Weapon 2 Swap", "Weapon 1/2 Swap" },
		[3] = { "Weapon 1 Set 3", "Weapon 2 Set 3", "Weapon 1/2 Set 3" },
	}
	local equipsAltWeapon = { [2] = false, [3] = false }
	for _, ch in ipairs(args.changes or {}) do
		if ch.kind == "item" then
			if ch.slot == "Weapon 1 Swap" or ch.slot == "Weapon 2 Swap" then
				equipsAltWeapon[2] = true
			elseif ch.slot == "Weapon 1 Set 3" or ch.slot == "Weapon 2 Set 3" then
				equipsAltWeapon[3] = true
			end
		end
	end

	local function restoreUnlockedSetFlags(setNum, savedFlags)
		local key = "set" .. setNum
		local skillsTab = build.skillsTab
		local restored = false
		for _, g in ipairs(skillsTab and skillsTab.socketGroupList or {}) do
			local locked = skillsTab.IsSocketGroupWeaponSetLocked and skillsTab:IsSocketGroupWeaponSetLocked(g)
			if not locked and savedFlags[g] ~= false and g[key] == false then
				g[key] = savedFlags[g]
				restored = true
			end
		end
		if restored and skillsTab then
			skillsTab.weaponSetValidityCache = nil
			build.buildFlag = true
		end
		return restored
	end

	local requestedSet
	local origGroupSet
	local mirroredWeapons = false
	local mirroredSlots = {}
	local autoSwitchedFrom, autoSwitchedTo
	if args.activeWeaponSet ~= nil then
		if type(args.activeWeaponSet) ~= "number" or (args.activeWeaponSet ~= 1 and args.activeWeaponSet ~= 2 and args.activeWeaponSet ~= 3) then
			error("invalid activeWeaponSet " .. tostring(args.activeWeaponSet) .. " (expected 1, 2, or 3)", 0)
		end
		requestedSet = args.activeWeaponSet
		origGroupSet = {}
		local key = "set" .. requestedSet
		for _, g in ipairs(build.skillsTab and build.skillsTab.socketGroupList or {}) do
			origGroupSet[g] = g[key]
		end
		setActiveWeaponSet(requestedSet)
		build.buildFlag = true
		runCallback("OnFrame")

		-- PoE 2 locked-weapon builds often export with empty Swap / Set 3 slots while reusing Weapon 1/2.
		-- When Weapon Set 2 or 3 is explicitly requested and both slots for that set are empty (and not populated
		-- by changes), mirror Weapon 1/2 into that set's weapon slots so its skills and passives evaluate cleanly.
		local altSlots = ALT_WEAPON_SLOTS[requestedSet]
		if altSlots and effectiveWeaponSet() ~= requestedSet and not equipsAltWeapon[requestedSet] then
			local slots = build.itemsTab and build.itemsTab.slots
			local w1 = slots and slots["Weapon 1"] and slots["Weapon 1"].selItemId or 0
			local w2 = slots and slots["Weapon 2"] and slots["Weapon 2"].selItemId or 0
			local s1 = slots and slots[altSlots[1]]
			local s2 = slots and slots[altSlots[2]]
			if (w1 > 0 or w2 > 0) and s1 and (s1.selItemId or 0) == 0 and (not s2 or (s2.selItemId or 0) == 0) then
				if w1 > 0 then
					s1:SetSelItemId(w1)
					mirroredSlots[#mirroredSlots + 1] = s1
				end
				if w2 > 0 and s2 then
					s2:SetSelItemId(w2)
					mirroredSlots[#mirroredSlots + 1] = s2
				end
				mirroredWeapons = true
				restoreUnlockedSetFlags(requestedSet, origGroupSet)
				build.buildFlag = true
				runCallback("OnFrame")
			end
		end

		-- If main_skill was not explicitly pinned, changes is not equipping a weapon for requestedSet, and the
		-- current mainSocketGroup cannot use requestedSet, auto-select the best enabled active skill group that can
		-- (preferring non-Default Attack groups, then groups dedicated to requestedSet, then highest DPS).
		if not explicitMainSkill and not equipsAltWeapon[requestedSet] and effectiveWeaponSet() ~= requestedSet then
			local origMain = build.mainSocketGroup
			local maxSet = (requestedSet == 3 or (build.itemsTab and build.itemsTab.GetWeaponSetCount and build.itemsTab:GetWeaponSetCount() == 3)) and 3 or 2
			local function isDedicated(g)
				for s = 1, maxSet do
					if s ~= requestedSet and g["set" .. s] ~= false then return false end
				end
				return true
			end
			local bestIdx, bestNonDefault, bestDedicated, bestDps
			for i, g in ipairs(build.skillsTab and build.skillsTab.socketGroupList or {}) do
				if i ~= origMain and g.enabled ~= false and g[key] ~= false then
					local hasActive = false
					for _, gem in ipairs(g.gemList or {}) do
						if gem.enabled ~= false and gem.gemData and gem.gemData.grantedEffect and not gem.gemData.grantedEffect.support then
							hasActive = true
							break
						end
					end
					if hasActive then
						build.mainSocketGroup = i
						build.buildFlag = true
						runCallback("OnFrame")
						if effectiveWeaponSet() == requestedSet then
							local nonDefault = (g.source ~= "Default Attack")
							local dedicated = isDedicated(g)
							local dps = num(output().CombinedDPS)
							local better = not bestIdx
								or (nonDefault ~= bestNonDefault and nonDefault)
								or (nonDefault == bestNonDefault and dedicated ~= bestDedicated and dedicated)
								or (nonDefault == bestNonDefault and dedicated == bestDedicated and dps > (bestDps or -1))
							if better then
								bestIdx, bestNonDefault, bestDedicated, bestDps = i, nonDefault, dedicated, dps
							end
						end
					end
				end
			end
			if bestIdx then
				autoSwitchedFrom = groupLabel(origMain)
				build.mainSocketGroup = bestIdx
				build.buildFlag = true
				runCallback("OnFrame")
				autoSwitchedTo = mainSkillName() or groupLabel(bestIdx)
			else
				build.mainSocketGroup = origMain
				build.buildFlag = true
				runCallback("OnFrame")
			end
		end

		-- If mirroring Weapon 1/2 still did not allow requestedSet (e.g. main_skill is explicitly locked to another set),
		-- revert the mirrored slots so we do not leave synthetic slot mutations behind.
		if mirroredWeapons and effectiveWeaponSet() ~= requestedSet then
			for _, slot in ipairs(mirroredSlots) do slot:SetSelItemId(0) end
			mirroredWeapons = false
			build.buildFlag = true
			runCallback("OnFrame")
		end
	end
	local skip = args.skipSkillDps == true
	local function snap() return { stats = M.readStats(output(), true), skills = skip and {} or skillDps() } end
	local before = snap()
	local allocatedWeaponSets = {}
	local touchedItem = false
	for _, ch in ipairs(args.changes or {}) do
		local err = mutate(ch)
		if err then error(err, 0) end
		if ch.kind == "item" then touchedItem = true end
		if ch.kind == "nodes" and ch.add and #ch.add > 0 and (ch.weaponSet == 1 or ch.weaponSet == 2 or ch.weaponSet == 3) then
			allocatedWeaponSets[ch.weaponSet] = true
		end
	end
	if requestedSet and touchedItem and origGroupSet then
		-- If switching to requestedSet before changes disabled a group solely because its swap/set3 weapon slot
		-- was empty, restore its original flag so PoB re-validates against the newly equipped item.
		restoreUnlockedSetFlags(requestedSet, origGroupSet)
	end
	runCallback("OnFrame")
	local after = snap()
	local warnings = buildWarnings()
	local evalSet = effectiveWeaponSet()
	if mirroredWeapons and ALT_WEAPON_SLOTS[requestedSet] then
		warnings[#warnings + 1] = string.format(
			"Weapon Set %d slots were empty; mirrored Weapon 1/Weapon 2 into %s (PoE 2 locked-weapon mode) to evaluate Weapon Set %d.",
			requestedSet, ALT_WEAPON_SLOTS[requestedSet][3], requestedSet
		)
	end
	if autoSwitchedFrom and autoSwitchedTo then
		warnings[#warnings + 1] = string.format(
			"Main skill group '%s' cannot use Weapon Set %d; auto-selected '%s' to evaluate Weapon Set %d (pass main_skill to choose a specific skill).",
			tostring(autoSwitchedFrom), requestedSet, tostring(autoSwitchedTo), requestedSet
		)
	end
	if requestedSet and evalSet ~= requestedSet then
		local label = groupLabel(build.mainSocketGroup)
		warnings[#warnings + 1] = string.format(
			"Requested active_weapon_set=%d, but the main skill group ('%s') cannot use Weapon Set %d (restricted or missing a compatible weapon in Weapon Set %d): DPS and stats reflect Weapon Set %d.",
			requestedSet, tostring(label), requestedSet, requestedSet, evalSet
		)
	end
	for ws = 1, 3 do
		if allocatedWeaponSets[ws] and ws ~= evalSet then
			warnings[#warnings + 1] = string.format(
				"Allocated passives on Weapon Set %d while the active weapon set is Weapon Set %d: DPS and stats reflect Weapon Set %d (Weapon Set %d allocations are still applied to the tree and saved in exported XML).",
				ws, evalSet, evalSet, ws
			)
		end
	end
	local xml
	if args.exportXml then
		xml = build:SaveDB("code")
		if type(xml) ~= "string" or not xml:find("<PathOfBuilding", 1, true) then
			error("Path of Building could not export modified build XML", 0)
		end
	end
	-- args.compare: each item alone on the changed build, via PoB's compare calculator (tens of ms each, main skill only).
	local compared
	if args.compare then
		local calc = build.calcsTab:GetMiscCalculator()
		compared = {}
		for i, c in ipairs(args.compare) do
			local item, err = newItem(c.text)
			compared[i] = item and { stats = M.readStats(calc({ repSlotName = c.slot, repItem = item })) } or { error = err }
		end
	end
	return {
		before = before,
		after = after,
		compared = compared,
		warnings = warnings,
		dropped_items = (#loadedDroppedItems > 0) and loadedDroppedItems or nil,
		active_weapon_set = evalSet,
		main_skill = mainSkillName(),
		main_socket_group = build.mainSocketGroup,
		xml = xml,
	}
end

function M.character(args)
	args = args or {}
	local r = M.summary()
	r.skillDps = skillDps()
	local okNc, nc = pcall(collectNotCounted)
	if okNc and type(nc) == "table" then
		r.not_counted = nc
	end
	if args.include_slot_impact then
		local okSi, si = pcall(computeSlotImpacts)
		if okSi and type(si) == "table" then
			r.slot_impacts = si
		end
	end
	return r
end

-- One request: { op, key, xml, args }. Returns a table to send back.
local KNOWN_OPS = { passives = true, anoints = true, items = true, runes = true, supports = true, whatif = true, character = true }
function M.handle(req)
	if not KNOWN_OPS[req.op] then error("unknown op " .. tostring(req.op)) end
	ensure(req)
	if req.op == "whatif" then return M.whatif(req.args or {}) end
	if req.op == "character" then return M.character(req.args or {}) end
	return M[req.op](req.args or {})
end

return M
