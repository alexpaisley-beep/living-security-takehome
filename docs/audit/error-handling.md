# Issue 3 — Error Handling & Observability

## Audit: how each handler currently handles errors

Five distinct, inconsistent strategies were in use across the 11 gRPC handlers:

| Strategy | Where | Effect |
|---|---|---|
| **`{ success: false, error }` envelope** | auth (register/login), posts (create/update/delete), comments, likes, follows, notifications, users.updateProfile, admin (all 7), bookmarks.toggle | gRPC status is **OK**; the error rides in the response body. Client must inspect `success`. |
| **Re-throw `new Error(msg)`** | auth.getCurrentUser | Adapter maps any plain `Error` to gRPC **INTERNAL** — a 404/401 is reported as a server fault. |
| **Unguarded throw (propagates)** | posts.getPost/getPosts/getUserPosts, users.getUser, feed.getHomeFeed | Service throws (e.g. "Post not found", "Authentication required") → gRPC **INTERNAL**. Semantics lost. |
| **Swallow to empty/default** | bookmarks.getBookmarkStatus → `{bookmarked:false}`, bookmarks.getBookmarkedPosts → `{posts:[]}` | Catches **all** errors (including auth failures) and returns a fake-success empty result — masks real bugs. |
| **Auth-optional try/catch** | feed.getExploreFeed, posts.getPost/getUserPosts, users.getUser | Wraps only token validation to allow anonymous reads — a legitimate pattern, kept. |

**Cross-cutting gaps:**
- gRPC status codes were effectively only `OK` or `INTERNAL`; no `NOT_FOUND`,
  `UNAUTHENTICATED`, `PERMISSION_DENIED`, `INVALID_ARGUMENT`, etc.
- **No request tracing** — nothing correlates a client error to server logs.
- **No structured logging** — only ad-hoc `console.log`/`console.error` in
  startup/shutdown; requests produced no logs at all.

## What was implemented

### 1. Unified error taxonomy → gRPC status (`src/lib/errors.ts`)
- `ErrorCode` enum whose members are the canonical gRPC status **names**
  (`NOT_FOUND`, `UNAUTHENTICATED`, `PERMISSION_DENIED`, `INVALID_ARGUMENT`,
  `ALREADY_EXISTS`, `FAILED_PRECONDITION`, `INTERNAL`), so each maps 1:1 to a
  gRPC code.
- `AppError` for new code to throw typed errors.
- `normalizeError()` classifies existing `throw new Error("...")` messages into
  the taxonomy via message heuristics — so we get correct status codes
  **without changing any thrown message string** (preserving client/test
  contracts).
- `toRpcError()` converts a thrown value into an `RpcError` whose `code` the
  grpc-backend adapter resolves to the right gRPC status, keeping the original
  message as `details`.

### 2. Request-level tracing (`src/lib/logger.ts`)
- An `AsyncLocalStorage` trace context. Each request gets a unique `traceId`
  (`crypto.randomUUID`), bound for the whole async call so every log line and
  any service-layer logging can read it via `currentTraceId()`.
- An inbound `x-trace-id` request-metadata header is honoured if present, so a
  trace can span the client → API boundary.

### 3. Structured logging
- `logger.{info,warn,error}` emit one JSON line per event including `traceId`,
  `timestamp`, and `level`. Each request logs `grpc_request` (with `service`,
  `method`, `status`, `durationMs`) on success and `grpc_request_failed` (with
  the mapped error `status` and `error` message) on failure.

### 4. Returning the trace id to the client
- The instrumentation writes the trace id to the **`x-trace-id` response
  trailer** (gRPC trailing metadata). This is the least contract-breaking
  mechanism — **no `.proto` message changes** — so existing response shapes and
  all client/test expectations are untouched.

### 5. Wiring (`src/lib/observability.ts` + `grpc/server.ts`)
- `instrument(serviceName, handler)` wraps every handler method with the above.
  Handlers are wrapped only at registration time in `server.ts`; the raw
  handler objects are unchanged, so existing handler unit tests (which import
  the raw objects) are unaffected.
- Handlers that already return `{ success: false }` envelopes keep doing so
  (their internal `catch` runs first, so `instrument`'s mapping never fires for
  them) — **backwards compatible**. Handlers that *throw* now yield a correct
  gRPC status instead of `INTERNAL`.

## Tests
- `src/lib/errors.test.ts` — every code maps to a real gRPC status; legacy
  messages classify correctly; `toRpcError` yields the right code + message.
- `src/lib/observability.test.ts` — unique trace id per call; inbound
  `x-trace-id` honoured; trace id returned in the response trailer and
  propagated into the async context for the service layer; one structured log
  line per request; thrown errors mapped to `RpcError` with the correct code,
  logged, message preserved.

## Known limitations
- Handlers that return `{ success: false }` envelopes still report gRPC `OK`;
  fully migrating them to status codes would change the client contract, so it
  was intentionally left out of scope. The taxonomy + `AppError` are in place
  for an incremental migration.
