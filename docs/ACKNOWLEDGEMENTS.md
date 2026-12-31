# Acknowledgements & Open-Source Credits

`exile-mcp` stands on the shoulders of the Path of Exile 2 open-source community, data maintainers, and lightweight JavaScript ecosystem. We gratefully acknowledge every project below.

---

## Community Data, Engines & Reference Projects

| Project | How `exile-mcp` uses it | License |
| --- | --- | --- |
| **[PathOfBuildingCommunity/PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2)** | Optional local headless LuaJIT DPS/EHP calculation engine (`exile-mcp setup-pob`) and authoritative skill/passive/item tree data. | MIT |
| **[repoe-fork/poe2](https://github.com/repoe-fork/poe2)** | Structured Path of Exile 2 game data (base items, mod pools, Atlas passive trees, and item metadata) used to build deterministic offline tables. | MIT / GGG game data |
| **[NeverSinkDev/NeverSink-Filter-for-PoE2](https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2)** | Inspiration and reference conventions for PoE 2 loot filter strictness tiers, base-type categories, and sound/beam styling in our filter generator and healer. | MIT |
| **[veiset/poe.re (`poe2.re`)](https://github.com/veiset/poe.re)** | Inspiration and parity reference for PoE 2 stash search syntax, Waystone/Tablet/Relic/Vendor regex conventions, and 1.0.1 token validation. *(Note: `veiset/poe.re` is AGPL-3.0; `exile-mcp` is MIT and is actively replacing any remaining reference tables with clean-room GGG-data-generated equivalents.)* | AGPL-3.0 (reference only) |
| **[poe2scout](https://poe2scout.com)** | Live league currency exchange rates, unique item baselines, and economy snapshots for PoE 2 leagues. | Community API |
| **[Craft of Exile](https://www.craftofexile.com)** | Reference mod-group weights, item-level tier breakpoints, and crafting simulation verification. | Community resource |
| **[poe2db.tw](https://poe2db.tw)** | Authoritative datamined PoE 2 (`1.0.1`) affix pools, item classes, currency mechanics, and boss/Atlas tables. | Community resource |

---

## Core Runtime & Website Libraries

`exile-mcp` keeps its runtime lightweight, pure-JS, and free of native C++ addons thanks to these open-source packages:

| Library | Role | License |
| --- | --- | --- |
| **[`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk)** | Model Context Protocol server transport and schema wiring | MIT |
| **[`zod`](https://github.com/colinhacks/zod)** | Runtime input validation and JSON Schema generation | MIT |
| **[`minisearch`](https://github.com/lucaong/minisearch)** | Offline full-text search across PoE 2 mechanics, uniques, and guides | MIT |
| **[`re2js`](https://github.com/le0pard/re2js)** | Pure-JS linear-time RE2 engine for 0-false-positive stash regex verification | BSD-3-Clause |
| **[`txml`](https://github.com/TobiasNickel/tXml)** | Fast pure-JS XML parser for Path of Building 2 build codes | MIT |
| **[`yalps`](https://github.com/Ivordir/YALPS)** | Pure-JS linear/integer programming solver for Spirit & socket optimization | MIT |
| **[`semver`](https://github.com/npm/node-semver)** | Version comparison for PoE 2 patches and PoB2 releases | ISC |
| **[Astro](https://astro.build)** & **[Pagefind](https://pagefind.app)** | Static site generation and zero-backend `Ctrl+K` full-text search for `exilemcp.com` | MIT |

---

## Grinding Gear Games Disclaimer

Path of Exile 2, all game mechanics, item names, icons, and datamined text are the property of **Grinding Gear Games**. `exile-mcp` is an independent, non-commercial, MIT-licensed community project and is not affiliated with or endorsed by Grinding Gear Games.
