## What and why

<!-- What does this change, and why is it needed? Link the issue. -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Breaking change
- [ ] Docs / tooling only

## Checklist

- [ ] `pnpm run validate` passes locally
- [ ] Tests added or updated (bug fixes start with a failing test)
- [ ] Docs updated (`README`, `docs/`, `docs/openapi.yaml`) where behaviour changed
- [ ] `CHANGELOG.md` updated, and the version agrees in `package.json` and `docs/openapi.yaml`
- [ ] I did not add an `await` between the storage `get` and `put` in `src/durable.ts`
- [ ] Security-relevant changes (auth, CORS, sanitization, caching, headers) are called out below

## Notes for reviewers

<!-- Risks, trade-offs, rollout or rollback considerations. -->
