import { commands, ExtensionContext } from 'vscode';

const MAVEN = 'maven';
const GRADLE = 'gradle';
const buildCommands = {
    [MAVEN]: 'maven.goal.custom',
    [GRADLE]: 'gradle.runBuild'
};

export interface BuildRequest {
    tool: typeof MAVEN | typeof GRADLE;
    buildFile: string;
    command: string;
    env: Record<string, string>;
}

export interface BuildProvider {
    run(request: BuildRequest): Promise<void>;
}

export const commandBuildProvider: BuildProvider = {
    async run({ tool, buildFile, command, env }) {
        await commands.executeCommand(buildCommands[tool], buildFile, command, env);
    }
};

/**
 * The language server attaches these commands to the code lenses that generate the Spring AOT metadata (see
 * `ClientCommandBuildCommandProvider`). Keep their arguments compatible with `maven.goal.custom` and `gradle.runBuild`.
 */
export function registerBuildCommands(context: ExtensionContext, buildProvider: Promise<BuildProvider>): void {
    context.subscriptions.push(
        commands.registerCommand('vscode-spring-boot.maven.goal', async (pom: string, goal: string, env: Record<string, string> = {}) =>
            (await buildProvider).run({ tool: MAVEN, buildFile: pom, command: goal, env })),
        commands.registerCommand('vscode-spring-boot.gradle.build', async (buildFile: string, command: string, env: Record<string, string> = {}) =>
            (await buildProvider).run({ tool: GRADLE, buildFile, command, env }))
    );
}
