# Contributing to `exile-mcp`

Thank you for contributing to `exile-mcp`! We keep the package lightweight, deterministic, and strictly verified against Path of Exile 2 (1.0) rules.

## Ground Rules

1. **Zero runtime npm dependencies**: Only Node.js 22+ built-ins (`node:fs`, `node:http`, `node:crypto`, `node:zlib`, etc.) are allowed at runtime. Do not add entries to `"dependencies"` in `package.json`.
2. **TypeScript ESM**: All source code in `src/` uses strict TypeScript with `.js` relative import specifiers (`moduleResolution: "NodeNext"`).
3. **PoE2 1.0 anti-hallucination**: Never re-introduce PoE1 rules (75% block cap, Alteration/Scouring orbs, Crafting Bench metacrafts, Fossils, Harvest Reforge, or Homogenising omens).
4. **Player-natural glossary**: All copy, docs, prompts, and skill files must pass `poe2_check_copy` (e.g. `12 div`, `180 ex per div`, `in div terms`, `Orb of Annulment`).
5. **No legacy remnants**: Keep the standalone repository free of internal project references.

## Development Workflow

```bash
npm install
npm run build
npm run typecheck
npm test
node dist/mcp/cli.js eval
node dist/mcp/cli.js doctor
```

Before opening a pull request:
- Add unit tests for new crafting levers, PoB2 parsers, regex edge cases, or adapters.
- Ensure all 15 checks in `exile-mcp eval` pass (`15/15`).
- Run `exile-mcp doctor` to confirm 30 tools, 8 resources, and 6 prompts remain healthy.
