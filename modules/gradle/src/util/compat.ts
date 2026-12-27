import * as vscode from "vscode";
import { getInternalExtension } from "../../../shared/internalApi";

export const JAVA_LANGUAGE_EXTENSION_ID = "redhat.java";
export const JAVA_DEBUGGER_EXTENSION_ID = "vscjava.vscode-java-debug";

export function isJavaLanguageSupportExtensionActivated(): boolean {
    const javaExt: vscode.Extension<unknown> | undefined = getJavaLanguageSupportExtension();
    return javaExt?.isActive || false;
}

export function getJavaLanguageSupportExtension(): vscode.Extension<unknown> | undefined {
    return getInternalExtension(JAVA_LANGUAGE_EXTENSION_ID);
}

export function getJavaDebuggerExtension(): vscode.Extension<unknown> | undefined {
    return getInternalExtension(JAVA_DEBUGGER_EXTENSION_ID);
}
