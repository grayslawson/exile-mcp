# Contributing to `exile-mcp`

Thank you for contributing to `exile-mcp`! We keep the package lightweight, deterministic, and strictly verified against Path of Exile 2 (1.0) rules.

## Ground Rules

1. **Lightweight, pure-JS dependencies (no native addons)**: Prefer Node.js 24+ built-ins (`node:fs`, `node:http`, `node:crypto`, `node:zlib`, etc.) where they fit cleanly; lightweight, pure-JS, zero-native-compile runtime dependencies are allowed when they meaningfully improve reliability or accuracy. Do not add native C++ addons or bloated dependencies.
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
- Run `exile-mcp eval` and investigate failures.
- Run `exile-mcp doctor` to confirm 68 tools, 14 resources, and 6 prompts remain healthy.

## Merging and releases

- PRs are squash-merged; the PR title (a Conventional Commit) becomes the changelog entry. For extra entries, end the PR body with more `fix: ...` / `feat: ...` paragraphs.
- [release-please](https://github.com/googleapis/release-please) keeps a release PR open. Merging it tags `vX.Y.Z` and runs `release.yml` (npm via Trusted Publishing, GitHub Release, MCP registry, GHCR image and Helm chart). Never hand-edit versions or push tags; `v*` tags cannot be moved or deleted.
- Checks don't start on the release PR by themselves: update its branch (or close and reopen it) to run them.
