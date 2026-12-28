'use strict';

import * as fs from 'fs';
import * as vscode from 'vscode';
import * as path from 'path';
import { Commands } from './commands';
import { extensions } from 'vscode';
import { getServerHome } from './javaServerStarter';
import { logger } from './log';
export interface JavaContributionSource {
	readonly id: string;
	readonly extensionPath: string;
	readonly packageJSON: any;
}

const ONESHOT_EXTENSION_ID = 'local.java-oneshot';
// Ignore separately installed upstream copies. Java OneShot reads all of its
// built-in contributions from the merged root manifest instead.
const UPSTREAM_EXTENSION_IDS = new Set([
	'redhat.java',
	'vscjava.vscode-java-debug',
	'vscjava.vscode-java-test',
	'vscjava.vscode-java-dependency',
	'vscjava.vscode-maven',
	'vscjava.vscode-gradle',
	'vscjava.vscode-java-pack',
	'vmware.vscode-spring-boot',
	'vscjava.vscode-spring-initializr',
	'vscjava.vscode-spring-boot-dashboard',
]);

export function getJavaExtensions(): readonly JavaContributionSource[] {
	return extensions.all.filter(extension =>
		extension.id === ONESHOT_EXTENSION_ID || !UPSTREAM_EXTENSION_IDS.has(extension.id));
}

export let existingExtensions: Array<string> = [];
export let buildFilePatterns: Array<string> = [];
// collectJavaExtensions runs several times per session, so each skipped bundle is logged once.
const loggedSkippedBundles = new Set<string>();

let javaShortcuts: Array<IJavaShortcut> | undefined;
export interface IJavaShortcut {
	title: string;
	command: string;
	arguments?: any[];
}
export function getShortcuts(): Array<IJavaShortcut> {
	if (javaShortcuts === undefined) {
		javaShortcuts = [];
		for (const extension of getJavaExtensions()) {
			const shortcuts = getShortcutsRegistration(extension);
			if (shortcuts) {
				javaShortcuts.push(...shortcuts);
			}
		}
	}
	return javaShortcuts;
}

function getShortcutsRegistration(extension: JavaContributionSource): Array<IJavaShortcut> | undefined {
	if (!extension) {
		return undefined;
	}
	const contributesSection = extension.packageJSON['contributes'];
	if (contributesSection) {
		const shortcuts = contributesSection['javaShortcuts'];
		if (shortcuts && Array.isArray(shortcuts) && shortcuts.length) {
			return shortcuts;
		}
	}
	return undefined;
}

/**
 * Collects the bundles that extensions contribute through `contributes.javaExtensions`.
 *
 * A contributed jar is left out when the server's `plugins` folder already has a jar with the
 * same file name. p2 names jars `<symbolicName>_<version>.jar`, so that is the same bundle at the
 * same version, and installing it again fails with "A bundle is already installed". For the same
 * reason, when several extensions contribute a jar with the same file name, only the first one's
 * is kept.
 */
export function collectJavaExtensions(extensions: readonly JavaContributionSource[], serverPluginsDir: string = path.join(getServerHome(), 'plugins')): string[] {
	const result = [];
	if (extensions && extensions.length) {
		const serverJars = listJars(serverPluginsDir);
		// The extension each collected jar's file name came from.
		const contributors = new Map<string, string>();
		for (const extension of extensions) {
			const contributesSection = extension.packageJSON['contributes'];
			if (contributesSection) {
				const javaExtensions = contributesSection['javaExtensions'];
				if (Array.isArray(javaExtensions) && javaExtensions.length) {
					for (const javaExtensionPath of javaExtensions) {
						const bundlePath = path.resolve(extension.extensionPath, javaExtensionPath);
						if (isDuplicateBundle(bundlePath, extension.id, serverJars, contributors)) {
							continue;
						}
						contributors.set(path.basename(bundlePath), extension.id);
						result.push(bundlePath);
					}
				}
			}
		}
	}
	// Make a copy of extensions:
	existingExtensions = result.slice();
	return result;
}

/**
 * Whether the server or an earlier extension (`contributors`: file name to extension ID) already
 * has a jar with this bundle's file name. Each skipped path is logged once per session, naming the
 * server or the extension whose copy is used; that copy itself isn't logged.
 */
function isDuplicateBundle(bundlePath: string, extensionId: string, serverJars: Set<string>, contributors: Map<string, string>): boolean {
	const fileName = path.basename(bundlePath);
	let reason: string;
	if (serverJars.has(fileName)) {
		reason = `the server already has ${fileName}`;
	} else if (contributors.has(fileName)) {
		reason = `${contributors.get(fileName)} already contributes ${fileName}`;
	} else {
		return false;
	}
	if (!loggedSkippedBundles.has(bundlePath)) {
		loggedSkippedBundles.add(bundlePath);
		logger.info(`Skipping ${bundlePath} contributed by ${extensionId}: ${reason}`);
	}
	return true;
}

function listJars(folder: string): Set<string> {
	try {
		return new Set(fs.readdirSync(folder).filter(file => file.endsWith('.jar')));
	} catch {
		// No server folder (for example, JDT LS started separately): skip nothing.
		return new Set();
	}
}

export function collectBuildFilePattern(extensions: readonly JavaContributionSource[]) {
	const result = [];
	if (extensions && extensions.length) {
		for (const extension of extensions) {
			const contributesSection = extension.packageJSON['contributes'];
			if (contributesSection) {
				const buildFilePatterns = contributesSection['javaBuildFilePatterns'];
				if (Array.isArray(buildFilePatterns) && buildFilePatterns.length) {
					result.push(...buildFilePatterns);
				}
			}
		}
	}
	buildFilePatterns = result.slice();
	return result;
}

export function getBundlesToReload(): string[] {
	const previousContributions: string[] = [...existingExtensions];
	const currentContributions = collectJavaExtensions(getJavaExtensions());
	if (isContributedPartUpdated(previousContributions, currentContributions)) {
		return currentContributions;
	}

	return [];
}

export async function onExtensionChange(extensions: readonly JavaContributionSource[]): Promise<void> {
	if (isContributedPartUpdated(buildFilePatterns, collectBuildFilePattern(extensions))) {
		return promptToReload();
	}

	const bundlesToRefresh: string[] = getBundlesToReload();
	if (bundlesToRefresh.length) {
		const success = await vscode.commands.executeCommand(Commands.EXECUTE_WORKSPACE_COMMAND, Commands.REFRESH_BUNDLES, bundlesToRefresh);
		if (!success) {
			// if hot refreshing bundle fails, fallback to reload window.
			return promptToReload();
		}
	}
}

function promptToReload() {
	const msg = `Java Extension Contributions changed, reloading ${vscode.env.appName} is required for the changes to take effect.`;
	const action = 'Reload';
	const restartId = Commands.RELOAD_WINDOW;
	vscode.window.showWarningMessage(msg, action).then((selection) => {
		if (action === selection) {
			vscode.commands.executeCommand(restartId);
		}
	});
}

export function isContributedPartUpdated(oldContributedPart: Array<string>, newContributedPart: Array<string>) {
	if (!oldContributedPart) {
		return false;
	}
	const oldContribution = new Set(oldContributedPart.slice());
	const newContribution = newContributedPart;
	const hasChanged = (oldContribution.size !== newContribution.length);
	if (!hasChanged) {
		for (const newExtension of newContribution) {
			if (!oldContribution.has(newExtension)) {
				return true;
			}
		}
	}
	return hasChanged;
}

export function getContributedBuildTools(): IBuildTool[] {
	const buildTypes: IBuildTool[] = [];
	for (const extension of getJavaExtensions()) {
		const javaBuildTools: IBuildTool[] = extension.packageJSON.contributes?.javaBuildTools;
		if (!Array.isArray(javaBuildTools)) {
			continue;
		}

		for (const buildType of javaBuildTools) {
			if (!isValidBuildTypeConfiguration(buildType)) {
				continue;
			}
			buildTypes.push(buildType);
		}
	}
	return buildTypes;
}

export interface IBuildTool {
	displayName: string;
	buildFileNames: string[];
}

function isValidBuildTypeConfiguration(buildType: IBuildTool): boolean {
	return !!buildType.displayName && !!buildType.buildFileNames;
}
