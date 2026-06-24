import { RpcError } from "@protobuf-ts/runtime-rpc";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorCode } from "./errors";
import { currentTraceId } from "./logger";
import { instrument, TRACE_HEADER } from "./observability";

describe("instrument (tracing + logging + error mapping)", () => {
	afterEach(() => vi.restoreAllMocks());

	it("assigns a unique trace id per call and returns it via the response trailer", async () => {
		const handler = instrument("TestService", {
			doThing: async () => ({ ok: true }),
		});

		const ctxA: { trailers?: Record<string, string | string[]> } = {};
		const ctxB: { trailers?: Record<string, string | string[]> } = {};
		await handler.doThing({}, ctxA);
		await handler.doThing({}, ctxB);

		expect(ctxA.trailers?.[TRACE_HEADER]).toBeTruthy();
		expect(ctxB.trailers?.[TRACE_HEADER]).toBeTruthy();
		expect(ctxA.trailers?.[TRACE_HEADER]).not.toBe(ctxB.trailers?.[TRACE_HEADER]);
	});

	it("honours an inbound x-trace-id from request metadata", async () => {
		const handler = instrument("TestService", { doThing: async () => ({}) });
		const ctx: {
			metadata: Record<string, string>;
			trailers?: Record<string, string | string[]>;
		} = { metadata: { [TRACE_HEADER]: "inbound-trace-123" } };

		await handler.doThing({}, ctx);
		expect(ctx.trailers?.[TRACE_HEADER]).toBe("inbound-trace-123");
	});

	it("propagates the trace id into the async context for the service layer", async () => {
		let seen: string | undefined;
		const handler = instrument("TestService", {
			doThing: async () => {
				seen = currentTraceId();
				return {};
			},
		});

		const ctx: {
			metadata: Record<string, string>;
			trailers?: Record<string, string | string[]>;
		} = { metadata: { [TRACE_HEADER]: "trace-xyz" } };
		await handler.doThing({}, ctx);
		expect(seen).toBe("trace-xyz");
	});

	it("logs one structured line per successful request including trace id", async () => {
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		const handler = instrument("TestService", { doThing: async () => ({}) });

		await handler.doThing({}, {});

		const entry = JSON.parse(logSpy.mock.calls.at(-1)![0] as string);
		expect(entry).toMatchObject({
			level: "info",
			message: "grpc_request",
			service: "TestService",
			method: "doThing",
			status: "OK",
		});
		expect(entry.traceId).toBeTruthy();
		expect(typeof entry.durationMs).toBe("number");
	});

	it("maps a thrown error to an RpcError with the right code, logs it, and preserves the message", async () => {
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const handler = instrument("TestService", {
			doThing: async () => {
				throw new Error("Post not found");
			},
		});

		await expect(handler.doThing({}, {})).rejects.toBeInstanceOf(RpcError);
		await expect(handler.doThing({}, {})).rejects.toMatchObject({
			code: ErrorCode.NOT_FOUND,
			message: "Post not found",
		});

		const entry = JSON.parse(errSpy.mock.calls.at(-1)![0] as string);
		expect(entry).toMatchObject({
			level: "error",
			message: "grpc_request_failed",
			status: ErrorCode.NOT_FOUND,
			error: "Post not found",
		});
		expect(entry.traceId).toBeTruthy();
	});
});
