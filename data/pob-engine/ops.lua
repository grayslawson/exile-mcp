-- What exile-mcp asks Path of Building to do with one build. Loaded by engine.lua, which keeps one PoB per process.
-- What-ifs use PoB's own calculator (GetMiscCalculator, behind its passive tooltips), so the build is never changed.
local M = {}
local loadedKey = nil

local function num(v) if type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge then return v end return 0 end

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
	if not req.xml or not req.xml:find("<PathOfBuilding2", 1, true) then error("not a PoE2 Path of Building build") end
	newBuild()
	local name = "b" .. tostring(req.key)
	loadBuildFromXML(req.xml, name)
	runCallback("OnFrame")
	if not build or build.buildName ~= name then error("Path of Building could not load this build") end
	checkIdentity(req.xml)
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
	if set.weaponSet ~= nil then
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
	return { base = numbers(baseOut), nodes = found, main_skill = group and group.activeEffect.grantedEffect.name or nil,
		main_socket_group = build.mainSocketGroup, active_weapon_set = activeSet, inactive_only = inactiveOnly }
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
	return { base = numbers(baseOut), items = found, main_skill = group and group.activeEffect.grantedEffect.name or nil }
end

-- Each candidate rune/soul core socketed into the target slot via GetMiscCalculator() in one pass.
function M.runes(args)
	local slotName = args.slot or "Weapon 1"
	local items = build.itemsTab
	local slot = items.activeItemSet[slotName] or items.slots[slotName]
	local equipped = slot and items.items[slot.selItemId]
	if not equipped then error("no item equipped in slot " .. tostring(slotName)) end
	local calc, baseOut = build.calcsTab:GetMiscCalculator()
	local baseRunes = {}
	for i, r in ipairs(equipped.runes or {}) do baseRunes[i] = r end
	local targetIdx = tonumber(args.socketIndex)
	if not targetIdx or targetIdx < 1 then
		targetIdx = nil
		for i, r in ipairs(baseRunes) do
			if r == "None" or r == "" then targetIdx = i; break end
		end
		if not targetIdx then targetIdx = 1 end
	end
	local replacedRune = baseRunes[targetIdx] or "None"
	local function withRune(runeName)
		local item = new("Item"):Item(equipped:BuildRaw())
		item.id = equipped.id
		local runes = {}
		for i, r in ipairs(baseRunes) do runes[i] = r end
		while #runes < targetIdx do runes[#runes + 1] = "None" end
		runes[targetIdx] = runeName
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
	local emptyStats = numbers(baseOut)
	if replacedRune ~= "None" and replacedRune ~= "" then
		local okEmpty, emptyOut = pcall(function()
			return calc({ repSlotName = slotName, repItem = withRune("None") })
		end)
		if okEmpty and emptyOut then emptyStats = numbers(emptyOut) end
	end
	local found = {}
	local runeDb = data and data.itemMods and data.itemMods.Runes or {}
	for i, runeName in ipairs(args.runes or {}) do
		if not runeDb[runeName] then
			found[i] = { name = runeName, error = "Path of Building does not know rune " .. tostring(runeName) }
		else
			local ok, res = pcall(function()
				local item = withRune(runeName)
				return { name = runeName, stats = numbers(calc({ repSlotName = slotName, repItem = item })) }
			end)
			found[i] = ok and res or { name = runeName, error = tostring(res) }
		end
	end
	local group = build.calcsTab.mainEnv and build.calcsTab.mainEnv.player.mainSkill
	return {
		base = numbers(baseOut),
		empty_base = emptyStats,
		slot = slotName,
		socket_index = targetIdx,
		replaced_rune = replacedRune,
		runes = found,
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

		local current = {}
		for _, s in ipairs(supports) do current[#current + 1] = { name = s.gem.nameSpec, dps_without = base.dps - s.lost } end
		return { base = base, candidates = found, current = current, skill = active.activeEffect.grantedEffect.name,
			skill_tags = active.activeEffect.gemData and active.activeEffect.gemData.tagString or nil }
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
	"MovementSpeedMod", "Str", "Dex", "Int", "ReqStr", "ReqDex", "ReqInt",
}

local function optnum(v) if type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge then return v end return nil end

function M.readStats(o)
	local s = {}
	for _, k in ipairs(M.STATS) do s[k] = optnum(o[k]) end
	if o.Minion then s.MinionDPS = optnum(o.Minion.CombinedDPS) end
	-- PoB's FullDPS needs skills ticked "include in full DPS"; without it use what PoB's own trade sort uses.
	if not s.FullDPS or s.FullDPS == 0 then s.FullDPS = (optnum(o.CombinedDPS) or 0) + (s.MinionDPS or 0) end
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
	return out
end

local function gemInfo(g)
	local ge = g.gemData and g.gemData.grantedEffect
	return { name = g.nameSpec, level = g.level, quality = g.quality, enabled = g.enabled ~= false,
		support = ge and ge.support or false, known = g.gemData ~= nil }
end

local function plain(s) return (tostring(s or ""):gsub("%^x%x%x%x%x%x%x", ""):gsub("%^%d", "")) end

local configList
local function configOptions()
	if not configList then configList = require("Modules.ConfigOptions") end
	return configList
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
		stats = M.readStats(o), items = slots, skills = skills,
		passives = { points = points, notables = notables, keystones = keystones, ascendancy = ascendancy },
		config = configDiff(), warnings = buildWarnings(),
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
			if type(ch.weaponSet) ~= "number" or (ch.weaponSet ~= 0 and ch.weaponSet ~= 1 and ch.weaponSet ~= 2) then
				return "invalid weaponSet " .. tostring(ch.weaponSet) .. " (expected 0, 1, or 2)"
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
							"passive '%s' (%d) can only be allocated with Weapon Set 1 or Weapon Set 2 (set weapon_set to 1 or 2)",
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

	local equipsSwapWeapon = false
	for _, ch in ipairs(args.changes or {}) do
		if ch.kind == "item" and (ch.slot == "Weapon 1 Swap" or ch.slot == "Weapon 2 Swap") then
			equipsSwapWeapon = true
			break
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
		if type(args.activeWeaponSet) ~= "number" or (args.activeWeaponSet ~= 1 and args.activeWeaponSet ~= 2) then
			error("invalid activeWeaponSet " .. tostring(args.activeWeaponSet) .. " (expected 1 or 2)", 0)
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

		-- PoE 2 locked-weapon builds often export with empty Weapon 1/2 Swap slots while reusing Weapon 1/2.
		-- When Weapon Set 2 is explicitly requested and both swap slots are empty (and not populated by changes),
		-- mirror Weapon 1/2 into Weapon 1/2 Swap so Set 2 skills and passives evaluate cleanly.
		if requestedSet == 2 and effectiveWeaponSet() ~= 2 and not equipsSwapWeapon then
			local slots = build.itemsTab and build.itemsTab.slots
			local w1 = slots and slots["Weapon 1"] and slots["Weapon 1"].selItemId or 0
			local w2 = slots and slots["Weapon 2"] and slots["Weapon 2"].selItemId or 0
			local s1 = slots and slots["Weapon 1 Swap"]
			local s2 = slots and slots["Weapon 2 Swap"]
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
				restoreUnlockedSetFlags(2, origGroupSet)
				build.buildFlag = true
				runCallback("OnFrame")
			end
		end

		-- If main_skill was not explicitly pinned, changes is not equipping a swap weapon, and the current
		-- mainSocketGroup cannot use requestedSet, auto-select the best enabled active skill group that can
		-- (preferring non-Default Attack groups, then groups dedicated to requestedSet, then highest DPS).
		if not explicitMainSkill and not equipsSwapWeapon and effectiveWeaponSet() ~= requestedSet then
			local origMain = build.mainSocketGroup
			local otherKey = "set" .. (requestedSet == 1 and 2 or 1)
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
							local dedicated = (g[otherKey] == false)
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

		-- If mirroring Weapon 1/2 still did not allow requestedSet (e.g. main_skill is explicitly locked to Set 1),
		-- revert the mirrored swap slots so we do not leave synthetic slot mutations behind.
		if mirroredWeapons and effectiveWeaponSet() ~= 2 then
			for _, slot in ipairs(mirroredSlots) do slot:SetSelItemId(0) end
			mirroredWeapons = false
			build.buildFlag = true
			runCallback("OnFrame")
		end
	end
	local skip = args.skipSkillDps == true
	local function snap() return { stats = M.readStats(output()), skills = skip and {} or skillDps() } end
	local before = snap()
	local allocatedWeaponSets = {}
	local touchedItem = false
	for _, ch in ipairs(args.changes or {}) do
		local err = mutate(ch)
		if err then error(err, 0) end
		if ch.kind == "item" then touchedItem = true end
		if ch.kind == "nodes" and ch.add and #ch.add > 0 and (ch.weaponSet == 1 or ch.weaponSet == 2) then
			allocatedWeaponSets[ch.weaponSet] = true
		end
	end
	if requestedSet and touchedItem and origGroupSet then
		-- If switching to requestedSet before changes disabled a group solely because its swap weapon slot
		-- was empty, restore its original flag so PoB re-validates against the newly equipped item.
		restoreUnlockedSetFlags(requestedSet, origGroupSet)
	end
	runCallback("OnFrame")
	local after = snap()
	local warnings = buildWarnings()
	local evalSet = effectiveWeaponSet()
	if mirroredWeapons then
		warnings[#warnings + 1] = "Weapon Set 2 slots were empty; mirrored Weapon 1/Weapon 2 into Weapon 1/2 Swap (PoE 2 locked-weapon mode) to evaluate Weapon Set 2."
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
	for ws = 1, 2 do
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
		active_weapon_set = evalSet,
		main_skill = mainSkillName(),
		main_socket_group = build.mainSocketGroup,
		xml = xml,
	}
end

function M.character()
	local r = M.summary()
	r.skillDps = skillDps()
	return r
end

-- One request: { op, key, xml, args }. Returns a table to send back.
local KNOWN_OPS = { passives = true, anoints = true, items = true, runes = true, supports = true, whatif = true, character = true }
function M.handle(req)
	if not KNOWN_OPS[req.op] then error("unknown op " .. tostring(req.op)) end
	ensure(req)
	if req.op == "whatif" then return M.whatif(req.args or {}) end
	if req.op == "character" then return M.character() end
	return M[req.op](req.args or {})
end

return M
