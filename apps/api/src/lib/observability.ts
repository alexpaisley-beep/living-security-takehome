import { normalizeError, toRpcError } from "./errors";
import { logger, newTraceId, runWithTrace } from "./logger";

export const TRACE_HEADER = "x-trace-id";

/**
 * Minimal shape of the per-call context that the grpc-backend adapter passes as
 * the second argument to every handler method. We only touch metadata/trailers.
 */
interface CallContext {
	metadata?: Record<string, string | string[] | undefined>;
	trailers?: Record<string, string | string[]>;
}

type HandlerMethod = (request: unknown, context?: CallContext) => Promise<unknown>;

function readIncomingTraceId(context?: CallContext): string | undefined {
	const raw = context?.metadata?.[TRACE_HEADER];
	if (Array.isArray(raw)) return raw[0];
	return raw;
}

/**
 * Wrap every method of a gRPC handler with request-level observability:
 *
 *  - assigns a unique trace id per call (or honours an inbound `x-trace-id`),
 *  - binds it to the async context so the whole service layer + logs see it,
 *  - returns it to the client via the `x-trace-id` response trailer (no proto
 *    contract change),
 *  - emits one structured log line per request with method, duration and
 *    outcome,
 *  - maps any thrown error onto the unified taxonomy / gRPC status code while
 *    preserving the original message.
 *
 * Raw handler objects are left untouched (and remain directly unit-testable);
 * instrumentation is applied where handlers are registered with the server.
 */
export function instrument<T extends object>(serviceName: string, handler: T): T {
	const source = handler as Record<string, unknown>;
	const wrapped = {} as Record<string, unknown>;

	for (const key of Object.keys(source)) {
		const original = source[key];
		if (typeof original !== "function") {
			wrapped[key] = original;
			continue;
		}

		const method = (original as HandlerMethod).bind(handler);
		wrapped[key] = async (request: unknown, context?: CallContext) => {
			const traceId = readIncomingTraceId(context) ?? newTraceId();
			if (context) {
				context.trailers = context.trailers ?? {};
				context.trailers[TRACE_HEADER] = traceId;
			}

			return runWithTrace(traceId, async () => {
				const start = Date.now();
				try {
					const result = await method(request, context);
					logger.info("grpc_request", {
						service: serviceName,
						method: key,
						status: "OK",
						durationMs: Date.now() - start,
					});
					return result;
				} catch (err) {
					const { code, message } = normalizeError(err);
					logger.error("grpc_request_failed", {
						service: serviceName,
						method: key,
						status: code,
						error: message,
						durationMs: Date.now() - start,
					});
					// Re-throw as RpcError so the adapter emits the correct gRPC
					// status code; the original message is preserved.
					throw toRpcError(err);
				}
			});
		};
	}

	return wrapped as T;
}
