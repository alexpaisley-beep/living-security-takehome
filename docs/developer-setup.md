# Developer Setup

Chirp is a pnpm + Turborepo monorepo (TanStack Start clients, gRPC API, SQLite).

## Prerequisites
- Node.js 22+
- pnpm 9.15 (`corepack enable` will pick it up from `packageManager`)

## First-time setup
```bash
pnpm install            # installs deps + sets up the git pre-commit hook (husky)
pnpm proto:generate     # generate gRPC TypeScript from .proto files
pnpm db:generate        # generate the Drizzle SQLite migration
pnpm db:migrate         # apply migrations
pnpm db:seed            # seed demo users + content
```

## Run the apps
```bash
pnpm dev                # everything (API :3001/gRPC :50051, user :3000, admin :3002)
pnpm dev:user           # just the user app
pnpm dev:api            # just the API
```
Seed logins: `alice@test.com / password123`, admin `admin@chirp.test / admin123`.

## Validate (what CI runs)
```bash
pnpm typecheck          # turbo run typecheck
pnpm lint               # turbo run lint   (biome)
pnpm test               # turbo run test   (vitest, all packages)
pnpm build              # turbo run build
pnpm test:e2e           # playwright (boots API + user app)
```
`lint:fix` / `format` apply Biome autofixes.

## Pre-commit hook
`pnpm install` installs a husky hook that runs **lint-staged** (Biome
check/format) on staged files only — fast enough to run on every commit. Bypass
with `git commit --no-verify` if ever needed.

## Notes
- Turbo only rebuilds packages affected by a change and their dependents
  (CI uses `turbo run … --affected`). Build artifacts are cached in `.turbo`.
- The API runs via `tsx` (no compiled output); its `build` task is a typecheck.
- If `proto:generate` fails behind a TLS-inspecting proxy, set
  `NODE_EXTRA_CA_CERTS` to your proxy CA bundle (Turbo passes it through).
