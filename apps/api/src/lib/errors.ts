import { RpcError } from "@protobuf-ts/runtime-rpc";

/**
 * Unified error taxonomy for the API.
 *
 * Each code is the canonical gRPC status NAME, so it maps 1:1 onto a gRPC
 * status code (the grpc-backend adapter resolves a thrown RpcError's `code`
 * against the grpc.status enum by name). Service/handler code can throw a
 * typed `AppError` and the transport layer turns it into the right status.
 */
export enum ErrorCode {
	INVALID_ARGUMENT = "INVALID_ARGUMENT",
	UNAUTHENTICATED = "UNAUTHENTICATED",
	PERMISSION_DENIED = "PERMISSION_DENIED",
	NOT_FOUND = "NOT_FOUND",
	ALREADY_EXISTS = "ALREADY_EXISTS",
	FAILED_PRECONDITION = "FAILED_PRECONDITION",
	INTERNAL = "INTERNAL",
}

export class AppError extends Error {
	readonly code: ErrorCode;

	constructor(code: ErrorCode, message: string) {
		super(message);
		this.name = "AppError";
		this.code = code;
	}

	static invalidArgument(message: string) {
		return new AppError(ErrorCode.INVALID_ARGUMENT, message);
	}
	static unauthenticated(message: string) {
		return new AppError(ErrorCode.UNAUTHENTICATED, message);
	}
	static permissionDenied(message: string) {
		return new AppError(ErrorCode.PERMISSION_DENIED, message);
	}
	static notFound(message: string) {
		return new AppError(ErrorCode.NOT_FOUND, message);
	}
	static alreadyExists(message: string) {
		return new AppError(ErrorCode.ALREADY_EXISTS, message);
	}
	static failedPrecondition(message: string) {
		return new AppError(ErrorCode.FAILED_PRECONDITION, message);
	}
	static internal(message: string) {
		return new AppError(ErrorCode.INTERNAL, message);
	}
}

/**
 * Heuristics that classify legacy `throw new Error("...")` messages into the
 * taxonomy. This lets us map existing services to correct gRPC status codes
 * WITHOUT changing their thrown message strings (preserving client/test
 * contracts). New code should throw `AppError` directly.
 */
const MESSAGE_RULES: Array<[RegExp, ErrorCode]> = [
	[/not found|does not exist|no longer exists/i, ErrorCode.NOT_FOUND],
	[
		/already exists|already taken|taken|already (liked|bookmarked|following)/i,
		ErrorCode.ALREADY_EXISTS,
	],
	[
		/authentication required|invalid or expired|invalid session|not authenticated|unauthorized/i,
		ErrorCode.UNAUTHENTICATED,
	],
	[
		/access required|access denied|permission|forbidden|only .*(your own|own posts|own comments)|cannot .* yourself|banned/i,
		ErrorCode.PERMISSION_DENIED,
	],
	[/expired|window has expired|already been/i, ErrorCode.FAILED_PRECONDITION],
	[
		/required|must be|invalid email or password|cannot be empty|too long|characters or less|invalid/i,
		ErrorCode.INVALID_ARGUMENT,
	],
];

export interface NormalizedError {
	code: ErrorCode;
	message: string;
}

/**
 * Normalize any thrown value into a `{ code, message }` pair using the
 * taxonomy. Unknown errors default to INTERNAL.
 */
export function normalizeError(err: unknown): NormalizedError {
	if (err instanceof AppError) {
		return { code: err.code, message: err.message };
	}

	const message = err instanceof Error ? err.message : String(err);

	for (const [pattern, code] of MESSAGE_RULES) {
		if (pattern.test(message)) {
			return { code, message };
		}
	}

	return { code: ErrorCode.INTERNAL, message: message || "Internal error" };
}

/**
 * Convert any thrown value into an RpcError whose `code` is a gRPC status name.
 * The grpc-backend adapter maps this to the correct gRPC status code while
 * preserving the original message (so existing message-based contracts hold).
 */
export function toRpcError(err: unknown): RpcError {
	if (err instanceof RpcError) {
		return err;
	}
	const { code, message } = normalizeError(err);
	return new RpcError(message, code);
}
