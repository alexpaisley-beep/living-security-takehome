import { status as grpcStatus } from "@grpc/grpc-js";
import { listEnumValues } from "@protobuf-ts/runtime";
import { describe, expect, it } from "vitest";
import { AppError, ErrorCode, normalizeError, toRpcError } from "./errors";

/** Resolve a gRPC status NAME to its numeric code, the way the adapter does. */
function grpcCodeFor(name: string): number | undefined {
	return listEnumValues(grpcStatus).find((v) => v.name === name)?.number;
}

describe("error taxonomy", () => {
	it("every ErrorCode maps to a real gRPC status code", () => {
		for (const code of Object.values(ErrorCode)) {
			expect(grpcCodeFor(code)).toBeTypeOf("number");
		}
	});

	describe("normalizeError", () => {
		it("preserves an explicit AppError code and message", () => {
			const result = normalizeError(AppError.permissionDenied("nope"));
			expect(result).toEqual({ code: ErrorCode.PERMISSION_DENIED, message: "nope" });
		});

		it.each([
			["Post not found", ErrorCode.NOT_FOUND],
			["User not found", ErrorCode.NOT_FOUND],
			["Username already taken", ErrorCode.ALREADY_EXISTS],
			["User with this email already exists", ErrorCode.ALREADY_EXISTS],
			["Authentication required", ErrorCode.UNAUTHENTICATED],
			["Invalid or expired session token", ErrorCode.UNAUTHENTICATED],
			["Admin access required", ErrorCode.PERMISSION_DENIED],
			["You can only edit your own posts", ErrorCode.PERMISSION_DENIED],
			["Edit window has expired (5 minutes)", ErrorCode.FAILED_PRECONDITION],
			["Post content is required", ErrorCode.INVALID_ARGUMENT],
			["Post content must be 280 characters or less", ErrorCode.INVALID_ARGUMENT],
			["Invalid email or password", ErrorCode.INVALID_ARGUMENT],
		])("classifies legacy message %j as %s", (message, expected) => {
			expect(normalizeError(new Error(message)).code).toBe(expected);
		});

		it("defaults unknown errors to INTERNAL", () => {
			expect(normalizeError(new Error("kaboom")).code).toBe(ErrorCode.INTERNAL);
			expect(normalizeError("a string").code).toBe(ErrorCode.INTERNAL);
		});
	});

	describe("toRpcError", () => {
		it("produces an RpcError whose code is a valid gRPC status name and keeps the message", () => {
			const rpc = toRpcError(new Error("Post not found"));
			expect(rpc.code).toBe(ErrorCode.NOT_FOUND);
			expect(rpc.message).toBe("Post not found");
			expect(grpcCodeFor(rpc.code)).toBe(grpcStatus.NOT_FOUND);
		});

		it("maps an authentication error to UNAUTHENTICATED gRPC status", () => {
			const rpc = toRpcError(AppError.unauthenticated("Authentication required"));
			expect(grpcCodeFor(rpc.code)).toBe(grpcStatus.UNAUTHENTICATED);
		});
	});
});
