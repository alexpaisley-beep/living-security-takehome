import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import { createSessionToken, requireAdmin, requireSuperAdmin, validateSessionToken } from "./auth";

/**
 * Trust-establishment tests.
 *
 * The fix for Issue 1 is that the API derives identity/role from a token it
 * signed itself. Clients forward that token verbatim and can no longer assert
 * their own userId/role. These tests prove a client cannot forge identity or
 * escalate privilege by supplying its own claims.
 */
describe("Client/API trust establishment", () => {
	it("accepts a token the API itself signed and derives identity from it", () => {
		const token = createSessionToken({ userId: "u1", username: "alice", role: "user" });
		const ctx = validateSessionToken(token);
		expect(ctx).toEqual({ userId: "u1", username: "alice", role: "user" });
	});

	it("rejects a token forged with a different (guessed) signing secret", () => {
		// Simulates a client trying to mint its own token to impersonate a user
		// or escalate to admin without knowing the API's real secret.
		const forged = jwt.sign(
			{ userId: "attacker", username: "attacker", role: "admin" },
			"not-the-real-secret",
		);
		expect(() => validateSessionToken(forged)).toThrow("Invalid or expired session token");
	});

	it("rejects an unsigned / 'alg:none' token", () => {
		const unsigned = jwt.sign({ userId: "attacker", username: "attacker", role: "admin" }, "", {
			algorithm: "none",
		});
		expect(() => validateSessionToken(unsigned)).toThrow("Invalid or expired session token");
	});

	it("rejects an expired token", () => {
		const expired = createSessionToken({ userId: "u1", username: "alice", role: "user" }, -1);
		expect(() => validateSessionToken(expired)).toThrow("Invalid or expired session token");
	});

	it("authorizes admin/moderator only based on the verified token role", () => {
		const adminCtx = validateSessionToken(
			createSessionToken({ userId: "a1", username: "admin", role: "admin" }),
		);
		const userCtx = validateSessionToken(
			createSessionToken({ userId: "u1", username: "bob", role: "user" }),
		);

		expect(() => requireAdmin(adminCtx)).not.toThrow();
		expect(() => requireAdmin(userCtx)).toThrow("Admin access required");
		expect(() => requireSuperAdmin(adminCtx)).not.toThrow();
		expect(() =>
			requireSuperAdmin(
				validateSessionToken(
					createSessionToken({ userId: "m1", username: "mod", role: "moderator" }),
				),
			),
		).toThrow("Super admin access required");
	});
});
