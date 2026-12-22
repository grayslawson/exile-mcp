# Repository Guidelines for Coding Agents

- **Live-catalog allowlist rule**: Never add or recommend a crafting currency, omen, essence, flux, or bench in `src/crafting/` unless it exists in `data/live-catalog-1.0.json` or is explicitly recorded in `VERIFIED_NON_EXCHANGE_1_0` in `scripts/audit-live-catalog.mjs` with an official GGG patch-note source URL.
- **No removed or legacy PoE 1 / EA items in active paths**: Never add `Omen of Corruption`, `Omen of Recombination`, `Expedition Recombinator`, `Orb of Alteration`, `Orb of Scouring`, `Orb of Regret`, `Chromatic Orb`, `Blessed Orb`, `Crafting Bench`, or other removed items to `VERIFIED_NON_EXCHANGE_1_0` or active planner recommendations. Block them in `src/crafting/validate.ts`.
- **Zero new runtime npm dependencies** unless explicitly approved; preserve the **66-tool** MCP surface and 100% Glama A JSON Schema property descriptions.
- **Player-natural glossary**: Never emit banned phrasing (`"the Divine"`, `"against the Divine"`, capitalized `"Divines"`, etc.).
