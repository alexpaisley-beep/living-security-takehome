# Issue 1 — Credential Security & Client/API Trust

## Vulnerability 1: Insecure password storage

### What it was
`apps/api/src/services/utils.ts` hashed passwords with a single round of
**SHA‑256 and a hard‑coded static salt** (`password + "salt"`):

```ts
createHash("sha256").update(password + "salt").digest("hex");
```

This is unsafe for password storage:

- **Fast hash.** SHA‑256 is designed to be fast. A commodity GPU computes
  billions of SHA‑256/sec, so offline brute force / dictionary attacks on a
  leaked `users` table are trivial.
- **Static, shared salt.** Every user shares the literal salt `"salt"`. Identical
  passwords produce identical hashes, so a single precomputed rainbow table
  cracks the whole table at once and equal passwords are visible by inspection.
- No per‑user salt, no key‑stretching, no memory hardness.

### How it could be exploited
Any read access to the database (SQL injection, leaked backup, insider, stolen
disk) yields the full hash table. Because the scheme is fast and unsalted, an
attacker recovers most plaintext passwords offline within minutes and reuses
them against this and other services (credential stuffing).

### Severity: **Critical**
Affects every account; leads directly to full account takeover at scale.

### Fix (backwards‑compatible migration)
- New passwords are stored with **scrypt** (memory‑hard KDF, `N=16384`) and a
  **unique 16‑byte random salt** per password. Format: `scrypt$<saltHex>$<keyHex>`.
  Verification is constant‑time (`crypto.timingSafeEqual`).
- `verifyPassword` still understands the **legacy** SHA‑256 format, so we can
  validate existing credentials even though we never had the plaintext.
- **Incremental upgrade on login** (`auth.service.ts → loginUser`): after a
  legacy credential verifies, we immediately re‑hash the just‑provided plaintext
  with scrypt and `UPDATE` the row. Users migrate transparently on their next
  login; wrong passwords never trigger an upgrade.
- `isLegacyHash()` is the single source of truth for "needs upgrade".

No schema change required — the existing `password_hash TEXT` column holds both
formats, distinguished by the `scrypt$` prefix.

## Vulnerability 2: Client‑asserted identity (broken trust establishment)

### What it was
The **clients** (`client-user`, `client-admin`) held a copy of the API's JWT
signing secret (`GRPC_JWT_SECRET`, with a hard‑coded default) and **minted their
own gRPC tokens** from cookie data:

```ts
jwt.sign({ userId: session.userId, username, role }, JWT_SECRET, ...)
```

The API blindly trusted these claims. Identity and **role** were asserted by the
client tier, not derived from a server‑verified credential. The admin client
even put its own `role` into the token.

### How it could be exploited
The signing secret lived in three packages with a shared default value. Anyone
who obtained it (source access, a leaked env, the default in any non‑configured
deployment) could forge a token for **any `userId` with `role: "admin"`** and the
API would grant full access — arbitrary impersonation **and** privilege
escalation. More fundamentally, the client was the authority for "who am I / what
role am I", which violates least authority.

### Severity: **Critical** (auth bypass / privilege escalation)

### Fix
The **API is the sole token issuer.** At login/registration it signs a token
whose `userId`/`username`/`role` are read from the **database**. Clients now:

- **store the API‑issued token** in their sealed `httpOnly` session cookie and
  **forward it verbatim** to the API;
- **no longer import `jsonwebtoken` or know `GRPC_JWT_SECRET`** — the
  client‑side `jwt.sign` and the secret were deleted from both clients.

The API continues to `validateSessionToken()` (verify signature + expiry) and
derives the `AuthContext` exclusively from the verified token. Client‑supplied
identity fields are never trusted. Handlers already pass `auth.userId` (not a
request field) into the services, so impersonation via request body was already
closed; this change closes the token‑forgery path.

## Tests proving the fixes
- `src/services/auth.migration.test.ts`
  - plaintext is never stored; new hashes are salted scrypt, unique per call;
  - a user with a **legacy** hash logs in successfully (no plaintext needed);
  - the hash is **upgraded to scrypt** after that login and still authenticates;
  - wrong passwords fail and do **not** trigger an upgrade.
- `src/middleware/auth.test.ts`
  - identity/role are derived from a token the API signed;
  - tokens forged with a wrong secret, `alg:none`, or expired are **rejected**,
    proving a client cannot mint its own identity or escalate to admin.
