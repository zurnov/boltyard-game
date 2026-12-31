# BOLTYARD

A browser robot-building team shooter: TypeScript, Vite, Three.js, Rapier, and an authoritative WebSocket server. Read `README.md` for how to run it, the Status table at the top of `PLAN.md` for where the work stands (`PLAN.md` is the source of truth for design, numbers and stages). The original author no longer maintains the project (see README).

## Development workflow

All development uses Matt Pocock's engineering skills (installed as user skills; see `docs/agents/`):

- **Implementing a ticket:** call the Skill tool with `implement`, passing the GitHub issue number. It uses `tdd` at agreed seams and finishes with `code-review`.
- **Bugs:** `diagnosing-bugs`. **Design questions:** `codebase-design`, `grill-with-docs`. **New tickets:** `to-tickets`.
- Issue numbers in the code and docs (`#8` onward) refer to the original private tracker, which was not published.
- Performance is a rule: `npm run check:budget` before landing any map or look change.

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues, used through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root, created lazily. See `docs/agents/domain.md`.
