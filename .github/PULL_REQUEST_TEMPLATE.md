## Summary
<!-- Describe what changed and why. Use Conventional Commits (feat:, fix:, perf:, docs:) so Release Please generates clean release notes. -->

## Verification Checklist
- [ ] `npm run version:check` passes
- [ ] `npm run build && npm run typecheck && npm test` passes
- [ ] `node dist/mcp/cli.js eval && node dist/mcp/cli.js eval --pricing && node dist/mcp/cli.js doctor` passes
- [ ] Any new runtime npm dependency is lightweight, pure-JS (no native addons), and improves reliability or accuracy
- [ ] Player-natural PoE2 copy checked (`poe2_check_copy`)
