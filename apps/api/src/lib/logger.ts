import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

interface TraceContext {
	traceId: string;
}

const traceStorage = new AsyncLocalStorage<TraceContext>();

/** Generate a new unique trace id for a request. */
export function newTraceId(): string {
	return randomUUID();
}

/**
 * Run `fn` with the given trace id bound to the async context. Any logging or
 * service-layer code executed within `fn` (including nested awaits) can read it
 * via `currentTraceId()`.
 */
export function runWithTrace<T>(traceId: string, fn: () => T): T {
	return traceStorage.run({ traceId }, fn);
}

/** The trace id of the in-flight request, if any. */
export function currentTraceId(): string | undefined {
	return traceStorage.getStore()?.traceId;
}

export type LogLevel = "info" | "warn" | "error";

/**
 * Structured logger. Emits one JSON line per event, always including the
 * current trace id (when inside a traced request) so logs for a single request
 * can be correlated in production.
 */
function emit(level: LogLevel, message: string, fields: Record<string, unknown> = {}): void {
	const entry = {
		level,
		message,
		traceId: currentTraceId(),
		timestamp: new Date().toISOString(),
		...fields,
	};
	const line = JSON.stringify(entry);
	if (level === "error") {
		console.error(line);
	} else {
		console.log(line);
	}
}

export const logger = {
	info: (message: string, fields?: Record<string, unknown>) => emit("info", message, fields),
	warn: (message: string, fields?: Record<string, unknown>) => emit("warn", message, fields),
	error: (message: string, fields?: Record<string, unknown>) => emit("error", message, fields),
};
