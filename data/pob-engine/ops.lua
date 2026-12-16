-- What exile-mcp asks Path of Building to do with one build. Loaded by engine.lua, which keeps one PoB per process.
-- What-ifs use PoB's own calculator (GetMiscCalculator, behind its passive tooltips), so the build is never changed.
local M = {}
local loadedKey = nil

local function num(v) if type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge then return v end return 0 end

-- DPS of the build's main skill (plus its minion's), PoB's total effective hit pool, capped resists and Spirit.
local function numbers(o)
	return { dps = num(o.CombinedDPS) + (o.Minion and num(o.Minion.CombinedDPS) or 0), ehp = num(o.TotalEHP),
		fire = num(o.FireResist), cold = num(o.ColdResist), lightning = num(o.LightningResist), chaos = num(o.ChaosResist),
		spirit = num(o.Spirit), spirit_unreserved = num(o.SpiritUnreserved) }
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
	return { base = numbers(baseOut), items = found, main_skill = group and group.activeEffect.grantedEffect.name or nil }
end

local function sharesFamily(a, b)
	for _, x in ipairs(a.gemFamily or {}) do
		for _, y in ipairs(b.gemFamily or {}) do
			if x == y then return true end
		end
	end
	return false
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
	loadedKey = nil -- the build is edited below, so the next request reloads it
	build.mainSocketGroup = index
	build.calcsTab:BuildOutput()
	for i, s in ipairs(group.displaySkillList or {}) do
		if s.activeEffect.grantedEffect.name == args.skill then group.mainActiveSkill = i end
	end
	local original = group.gemList
	local function measure(gemList)
		group.gemList = gemList
		build.skillsTab:ProcessSocketGroup(group)
		-- not CalcsTab:GetMiscCalculator, which hands back the one cached at the last full build
		local _, out = build.calcsTab.calcs.getMiscCalculator(build)
		return numbers(out)
	end
	local function without(skip, extra)
		local list = {}
		for _, gem in ipairs(original) do
			if gem ~= skip then list[#list + 1] = gem end
		end
		list[#list + 1] = extra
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
			local entry = { gem = gem, effect = effect, lost = lost }
			supports[#supports + 1] = entry
			-- a support PoB counts nothing for (utility, or a condition not ticked in Config) can't be judged by DPS
			local measurable = lost > 0.0005 * base.dps
			if measurable and (not weakest or lost < weakest.lost) then weakest = entry end
		end
	end
	weakest = weakest or supports[#supports]

	local usedLineage = {}
	for _, g in ipairs(build.skillsTab.socketGroupList) do
		if g ~= group then
			for _, gem in ipairs(g.gemList) do usedLineage[gem.nameSpec] = true end
		end
	end

	local found = {}
	for _, gemData in pairs(data.gems) do
		local effect = gemData.grantedEffect
		if effect and effect.support and not gemData.name:find("DNT", 1, true) and calcLib.canGrantedEffectSupportActiveSkill(effect, active)
			and not (effect.isLineage and usedLineage[gemData.name]) then
			local replaced, socketed = weakest, false
			for _, s in ipairs(supports) do
				if s.effect == effect then socketed = true
				elseif sharesFamily(s.effect, effect) then replaced = s end
			end
			if not socketed then
				local gem = { nameSpec = gemData.name, level = gemData.naturalMaxLevel or 1, quality = 0, count = 1,
					enabled = true, enableGlobal1 = true, enableGlobal2 = true }
				found[#found + 1] = { name = gemData.name, replaces = replaced and replaced.gem.nameSpec or nil,
					stats = measure(without(replaced and replaced.gem, gem)), lineage = effect.isLineage or false,
					description = effect.description, tags = gemData.tagString }
			end
		end
	end
	measure(original)

	local current = {}
	for _, s in ipairs(supports) do current[#current + 1] = { name = s.gem.nameSpec, dps_without = base.dps - s.lost } end
	return { base = base, candidates = found, current = current, skill = active.activeEffect.grantedEffect.name,
		skill_tags = active.activeEffect.gemData and active.activeEffect.gemData.tagString or nil }
end

-- One request: { op, key, xml, args }. Returns a table to send back.
function M.handle(req)
	if req.op ~= "passives" and req.op ~= "anoints" and req.op ~= "items" and req.op ~= "supports" then error("unknown op " .. tostring(req.op)) end
	ensure(req)
	return M[req.op](req.args or {})
end

return M
