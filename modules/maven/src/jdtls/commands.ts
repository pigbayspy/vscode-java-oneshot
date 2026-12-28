// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { JavaExtensionNotActivatedError } from "../utils/errorUtils";
import { getService } from "../../../shared/services";

const JAVA_EXECUTE_WORKSPACE_COMMAND = "java.execute.workspaceCommand";

// tslint:disable-next-line:export-name
export async function executeJavaLanguageServerCommand<R>(...rest: unknown[]): Promise<R> {
    try {
        await getService('language').ready;
    } catch {
        throw new JavaExtensionNotActivatedError(
            `Cannot execute command ${JAVA_EXECUTE_WORKSPACE_COMMAND}: the Java OneShot language service is unavailable.`);
    }
    return vscode.commands.executeCommand<R>(JAVA_EXECUTE_WORKSPACE_COMMAND, ...rest) as Promise<R>;
}

export function isJavaLanguageServerStandard(): boolean {
    return getService('language').api?.serverMode === "Standard";
}
