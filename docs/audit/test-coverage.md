# Issue 4 — Test Infrastructure & Coverage

## How the suites are structured

- **API unit tests** (`vitest`, node env). `tests/setup.ts` mocks `src/db` with a
  fresh `:memory:` libsql database **per test file** and a global `beforeEach`
  that `DELETE`s every table. Helpers in `tests/helpers.ts` create users/posts/
  comments/likes/follows.
- **Client unit tests** (`vitest`, jsdom) — component + util tests with mocks for
  stylex / tanstack-start / vinxi-http.
- **Client E2E** (`playwright`) — real browser against the running user app +
  API, seeded users in `tests/e2e/fixtures/test-helpers.ts`.

## Coverage gaps found

### Untested services (before this work)
`admin`, `bookmarks`, `feed`, `mentions`, `notifications`, `search`, `users`
had **no** service tests. Tested: `auth`, `comments`, `follows`, `likes`,
`posts`.

### Untested handlers
`bookmarks`, `feed`, `follows`, `notifications`, `search`, `users` handlers have
no handler tests (only `admin`, `auth`, `comments`, `likes`, `posts` do).

### Untested error paths
- The "swallow to empty" handlers (`bookmarks.getBookmarkStatus`,
  `getBookmarkedPosts`) had no test asserting what happens on an invalid token —
  and in fact they hide the failure, which a test would have surfaced.
- gRPC status-code mapping was untested (there essentially was none).
- No test asserted request tracing/logging (there was none).

### Test-isolation observations
- **API unit tests: good.** Per-file in-memory DB + `beforeEach` truncation +
  `vi.clearAllMocks()/resetAllMocks()` in handler tests gives clean isolation.
- **Schema drift risk (maintainability).** The in-memory schema in
  `tests/setup.ts` is **hand-written DDL duplicated** from
  `packages/db-schema/src/schema.ts`. If a column/table is added to the real
  schema but not to `setup.ts`, tests silently diverge from production. This is
  the main "helper that hurts maintainability" — flagged for a future change to
  derive the test schema from the Drizzle schema / migrations.
- **E2E shared mutable users.** `fullyParallel: true` with a small set of shared
  seed users (alice/bob/…) means mutation-heavy specs could interfere. This is
  mitigated in CI by `workers: 1` (serial), which is the pragmatic isolation
  guard; left as-is to avoid destabilizing green tests.

### Helper patterns
- **Good:** `tests/helpers.ts` (API) and `loginAs`/`waitForHydration` (E2E)
  centralize setup and read clearly.
- **Hurts:** the duplicated DDL above; and helpers hashing passwords via the
  real `hashPassword` (now scrypt) — fine, but migration scenarios must insert
  legacy hashes explicitly (done in `auth.migration.test.ts`).

## Focused coverage added (for the Issue 1–3 changes)
- `services/auth.migration.test.ts` — credential storage + legacy→scrypt
  migration + wrong-password handling.
- `middleware/auth.test.ts` — client impersonation/forgery rejection.
- `services/query-performance.test.ts` — N+1 regression guards (constant query
  counts) + response shape for feed / bookmarks / profile.
- `services/feed.service.test.ts` — previously-untested feed service (home +
  explore, like flags, empty-feed edge).
- `lib/errors.test.ts` — taxonomy → gRPC status mapping.
- `lib/observability.test.ts` — trace id generation/propagation/return + logging
  + error mapping.

Net: API tests went from **138 → 178** passing.

## Recommended next steps (not done here, to stay surgical)
1. Derive the in-memory test schema from the Drizzle schema to kill drift.
2. Add handler tests for bookmarks/feed/follows/notifications/search/users.
3. Give each E2E spec its own freshly-registered user to enable safe parallelism.
