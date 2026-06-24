import { createHash } from "crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db, schema } from "../db";
import { loginUser } from "./auth.service";
import { generateId, hashPassword, isLegacyHash, verifyPassword } from "./utils";

const { users } = schema;

/**
 * Reproduces the INSECURE legacy credential format (unsalted, static-salt
 * SHA-256) so we can prove (a) the vulnerability existed and (b) existing users
 * with such credentials can still log in and are transparently upgraded.
 */
function legacySha256(password: string): string {
	return createHash("sha256")
		.update(password + "salt")
		.digest("hex");
}

async function insertLegacyUser(email: string, password: string) {
	const id = generateId();
	await db.insert(users).values({
		id,
		email,
		username: `u-${id}`,
		displayName: "Legacy User",
		passwordHash: legacySha256(password), // stored with the old insecure scheme
		role: "user",
	});
	return id;
}

describe("Credential storage security", () => {
	describe("hashPassword (storage format)", () => {
		it("never stores the plaintext password", async () => {
			const stored = await hashPassword("password123");
			expect(stored).not.toContain("password123");
		});

		it("uses salted scrypt, not the legacy SHA-256 format", async () => {
			const stored = await hashPassword("password123");
			expect(stored.startsWith("scrypt$")).toBe(true);
			expect(isLegacyHash(stored)).toBe(false);
			// Legacy unsalted SHA-256 is a bare 64-char hex string.
			expect(stored).not.toMatch(/^[a-f0-9]{64}$/);
		});

		it("produces a unique hash per call (random salt) for the same password", async () => {
			const a = await hashPassword("password123");
			const b = await hashPassword("password123");
			expect(a).not.toBe(b);
			expect(await verifyPassword("password123", a)).toBe(true);
			expect(await verifyPassword("password123", b)).toBe(true);
		});

		it("rejects the wrong password", async () => {
			const stored = await hashPassword("correct-horse");
			expect(await verifyPassword("wrong-horse", stored)).toBe(false);
		});
	});

	describe("backwards-compatible migration on login", () => {
		it("identifies legacy hashes", () => {
			expect(isLegacyHash(legacySha256("password123"))).toBe(true);
		});

		it("lets a user with a legacy credential log in (no plaintext needed)", async () => {
			await insertLegacyUser("legacy@test.com", "password123");

			const result = await loginUser({ email: "legacy@test.com", password: "password123" });
			expect(result.userId).toBeDefined();
			expect(result.sessionToken).toBeDefined();
		});

		it("upgrades the stored hash to scrypt after a successful legacy login", async () => {
			const id = await insertLegacyUser("upgrade@test.com", "password123");

			const before = await db.select().from(users).where(eq(users.id, id)).get();
			expect(isLegacyHash(before!.passwordHash)).toBe(true);

			await loginUser({ email: "upgrade@test.com", password: "password123" });

			const after = await db.select().from(users).where(eq(users.id, id)).get();
			expect(after!.passwordHash).not.toBe(before!.passwordHash);
			expect(isLegacyHash(after!.passwordHash)).toBe(false);
			expect(after!.passwordHash.startsWith("scrypt$")).toBe(true);

			// And the upgraded credential still authenticates.
			const relogin = await loginUser({ email: "upgrade@test.com", password: "password123" });
			expect(relogin.userId).toBe(id);
		});

		it("rejects a wrong password against a legacy hash and does NOT upgrade it", async () => {
			const id = await insertLegacyUser("wrongpw@test.com", "password123");

			await expect(
				loginUser({ email: "wrongpw@test.com", password: "not-the-password" }),
			).rejects.toThrow("Invalid email or password");

			const after = await db.select().from(users).where(eq(users.id, id)).get();
			expect(isLegacyHash(after!.passwordHash)).toBe(true); // unchanged
		});
	});
});
