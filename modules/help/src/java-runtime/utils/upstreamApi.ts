// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as path from "path";
import * as vscode from "vscode";
import { ToolingRuntimeInfo } from "../types";
import { getService } from "../../../../shared/services";

const expandHomeDir = require("expand-home-dir");

export interface RequirementsData {
    tooling_jre: string | undefined;  // Used to launch Java extension.
    tooling_jre_version: number;
    java_home: string | undefined; // Used as default project JDK.
    java_version: number;
}

export function getRequiredJdkVersion(): number {
    return 25;
}

export function getToolingRuntimeInfo(): ToolingRuntimeInfo {
    const requiredJdkVersion = getRequiredJdkVersion();
    const info: ToolingRuntimeInfo = { requiredJdkVersion };
    const languageService = getService<{ javaRequirement?: RequirementsData; status?: string }>('language');
    const api = languageService.active ? languageService.api : undefined;
    if (api?.status === "Error") {
        info.javaHomeError = vscode.l10n.t("The Java OneShot language service reports an error. Open the Java logs for details.");
    }
    const requirements = api?.javaRequirement;
    if (!requirements) {
        return info;
    }
    info.javaDotHome = requirements.tooling_jre;
    info.toolingJreVersion = requirements.tooling_jre_version;
    if (requirements.tooling_jre && requirements.tooling_jre_version < requiredJdkVersion) {
        info.javaHomeWarning = vscode.l10n.t("The runtime reported by the Java OneShot language service uses Java {0}, below the required Java {1}. Open the Java logs for details.", requirements.tooling_jre_version, requiredJdkVersion);
    }

    const configuredHome = vscode.workspace.getConfiguration().get<string>("java.jdt.ls.java.home");
    if (configuredHome && requirements.tooling_jre && !sameHome(expandHomeDir(configuredHome), requirements.tooling_jre)) {
        // Use the version reported by the language service, not another local runtime probe.
        const configuredVersion = sameHome(expandHomeDir(configuredHome), requirements.java_home)
            ? requirements.java_version : undefined;
        const configurationWarning = configuredVersion && configuredVersion < requiredJdkVersion
            ? vscode.l10n.t("The configured 'java.jdt.ls.java.home' uses Java {0}, below the required Java {1}. The Java OneShot language service reports a different runtime.", configuredVersion, requiredJdkVersion)
            : vscode.l10n.t("The configured 'java.jdt.ls.java.home' differs from the runtime reported by the Java OneShot language service. Open the Java logs for details.");
        info.javaHomeWarning = [info.javaHomeWarning, configurationWarning].filter(Boolean).join(" ");
    }
    return info;
}

function sameHome(left: string, right?: string): boolean {
    if (!right) {
        return false;
    }
    const normalize = (home: string) => process.platform === "win32"
        ? path.resolve(home).toLowerCase() : path.resolve(home);
    return normalize(left) === normalize(right);
}
