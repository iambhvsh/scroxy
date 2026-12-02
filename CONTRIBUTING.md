# Contributing

Thanks for helping improve scroxy. This guide keeps changes fast to review and safe to ship.

## Getting started

Requirements: Node.js 24 and pnpm (the exact version is pinned in `package.json` under `packageManager`; use Corepack).

```bash
corepack enable
pnpm install
cp .dev.vars.example .dev.vars
pnpm run dev
```

## Before you open a pull request

```bash
pnpm run validate
```

That runs, in order: Biome lint and format check, strict TypeScript, unit/integration/contract/config tests with coverage
gates, OpenAPI lint, and the end-to-end suite against the real Workers runtime. CI runs the same checks.

Useful shortcuts: `pnpm run lint:fix` (auto-fix style), `pnpm test` (fast tests only), `pnpm run test:e2e` (real runtime).

## What a good change looks like

- **Small and focused.** One concern per PR.
- **Tested.** Bug fixes start with a failing test. New behaviour has tests at the right level (unit for pure logic,
  integration for routing, e2e for anything that depends on Durable Object or runtime semantics).
- **Documented.** Update `README.md`, `docs/`, `docs/openapi.yaml`, and `CHANGELOG.md` when behaviour changes. Tests check
  that the version agrees across `package.json`, the spec and the changelog, that every setting is documented, and that the
  spec matches the routes.
- **Secure.** Read [docs/threat-model.md](docs/threat-model.md) if you touch auth, CORS, sanitization, caching or headers.
- **Careful with `durable.ts`.** Do not add an `await` between the storage read and write. The e2e concurrency test exists
  to catch exactly that mistake.

## Conventions

- Strict TypeScript, no `any`, no non-null assertions. Biome is the source of truth for style.
- Single-word module names under `src/`.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `test:`,
  `chore:`). Mark breaking changes with `!` and explain them in the body.
- Never commit secrets. `.dev.vars` is git-ignored.

## Architecture decisions

If your change is the kind of thing a future maintainer would ask "why?" about, add an ADR under `docs/adr/`.

## Releasing (maintainers)

1. Update `CHANGELOG.md` and bump the version in `package.json` and `docs/openapi.yaml`. A test fails if they disagree.
2. Merge to `main`, then tag `vX.Y.Z`. The Deploy workflow validates, deploys, and smoke-tests.
3. Create a GitHub release from the tag using the changelog entry.

## Reporting security issues

Do **not** open a public issue. See [SECURITY.md](SECURITY.md).

## Code of conduct

Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).
