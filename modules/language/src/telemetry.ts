import { ExtensionContext } from "vscode";

/**
 * Telemetry is disabled for Java OneShot. This module keeps the upstream API
 * surface so callers stay unchanged, but nothing is collected or sent.
 */
export namespace Telemetry {

	export const STARTUP_EVT = "startup";
	export const COMPLETION_EVENT = "textCompletion";
	export const SERVER_INITIALIZED_EVT = "java.workspace.initialized";
	export const LS_ERROR = "java.ls.error";

	export async function startTelemetry(_context: ExtensionContext): Promise<void> {
		return undefined;
	}

	export async function sendTelemetry(_eventName: string, _data?: object): Promise<void> {
		return undefined;
	}
}
