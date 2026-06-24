import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// scrypt cost parameters. N=16384 keeps per-login cost in the low-ms range
// while remaining memory-hard enough to make offline brute force expensive.
const SCRYPT_N = 16384;
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_PREFIX = "scrypt";

function scryptKey(password: string, salt: Buffer, keylen: number): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		scrypt(password, salt, keylen, { N: SCRYPT_N }, (err, derivedKey) => {
			if (err) reject(err);
			else resolve(derivedKey);
		});
	});
}

/**
 * Generate a simple ID
 */
export function generateId(): string {
	return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

/**
 * Legacy hash: unsalted (static-salt) SHA-256. RETAINED ONLY so existing
 * seeded credentials can be verified once and transparently upgraded on login.
 * Never use this to store new passwords.
 */
function legacyHash(password: string): string {
	const hash = createHash("sha256");
	hash.update(`${password}salt`);
	return hash.digest("hex");
}

/**
 * Returns true if the stored hash uses the insecure legacy SHA-256 format and
 * should be re-hashed with scrypt after a successful login.
 */
export function isLegacyHash(stored: string): boolean {
	return !stored.startsWith(`${SCRYPT_PREFIX}$`);
}

/**
 * Hash a password for storage using scrypt with a unique random salt.
 * Output format: `scrypt$<saltHex>$<derivedKeyHex>`.
 */
export async function hashPassword(password: string): Promise<string> {
	const salt = randomBytes(SCRYPT_SALT_BYTES);
	const derived = await scryptKey(password, salt, SCRYPT_KEYLEN);
	return `${SCRYPT_PREFIX}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

/**
 * Verify a password against a stored hash. Supports both the secure scrypt
 * format and the legacy SHA-256 format (for incremental migration). Comparison
 * is constant-time to avoid leaking information through timing.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
	if (isLegacyHash(stored)) {
		// Legacy SHA-256 verification. Use timing-safe compare on equal-length hex.
		const candidate = legacyHash(password);
		const a = Buffer.from(candidate);
		const b = Buffer.from(stored);
		return a.length === b.length && timingSafeEqual(a, b);
	}

	const [, saltHex, keyHex] = stored.split("$");
	if (!saltHex || !keyHex) {
		return false;
	}
	const salt = Buffer.from(saltHex, "hex");
	const expected = Buffer.from(keyHex, "hex");
	const derived = await scryptKey(password, salt, expected.length);
	return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/**
 * Convert Date to protobuf Timestamp
 */
export function toProtoTimestamp(date: Date): { seconds: bigint; nanos: number } {
	const ms = date.getTime();
	return {
		seconds: BigInt(Math.floor(ms / 1000)),
		nanos: (ms % 1000) * 1000000,
	};
}

/**
 * Convert protobuf Timestamp to Date
 */
export function fromProtoTimestamp(timestamp: { seconds: bigint; nanos: number }): Date {
	return new Date(Number(timestamp.seconds) * 1000 + timestamp.nanos / 1000000);
}
