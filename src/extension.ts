import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext): void {
  const disposable = vscode.commands.registerCommand('java-oneshot.helloWorld', () => {
    vscode.window.showInformationMessage('Hello World from Java OneShot!');
  });

  context.subscriptions.push(disposable);
}

export function deactivate(): void {}
