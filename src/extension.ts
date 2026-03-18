import * as vscode from 'vscode';
import { getCMakeToolsApi, Version, Project } from 'vscode-cmake-tools';
import * as path from 'path';
import { readFile, writeFile } from 'fs/promises';

let projectDisposables: vscode.Disposable[] = [];

export async function activate(context: vscode.ExtensionContext) {
    const api = await getCMakeToolsApi(Version.v2);
    if (!api) { return; }

    async function hookProject() {
        for (const d of projectDisposables) { d.dispose(); }
        projectDisposables = [];

        const folderPath = api!.getActiveFolderPath();
        if (!folderPath) { return; }

        const project = await api!.getProject(vscode.Uri.file(folderPath));
        if (!project) { return; }

        projectDisposables.push(project.onSelectedConfigurationChanged(() => sync(project)));
        await sync(project);
    }

    context.subscriptions.push(api.onActiveProjectChanged(hookProject));
    context.subscriptions.push({ dispose() { for (const d of projectDisposables) { d.dispose(); } } });
    await hookProject();
}

async function sync(project: Project) {
    const buildDir = await project.getBuildDirectory();
    if (!buildDir) { return; }

    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!workspaceRoot) { return; }

    const dbPath = buildDir.startsWith(workspaceRoot)
        ? path.relative(workspaceRoot, buildDir)
        : buildDir;

    const changed = await updateClangdConfig(path.join(workspaceRoot, '.clangd'), dbPath);
    if (!changed) { return; }

    try {
        await vscode.commands.executeCommand('clangd.restart');
    } catch {
        // clangd not ready yet.
    }
}

/**
 * Updates the CompilationDatabase directive in a .clangd config file.
 * Makes a targeted edit if the file already exists, preserving all other content.
 * Returns true if the file was modified, false if it already had the correct value.
 */
async function updateClangdConfig(clangdPath: string, dbPath: string): Promise<boolean> {
    const newDirective = `  CompilationDatabase: ${dbPath}`;
    let content: string;

    try {
        content = await readFile(clangdPath, 'utf-8');
    } catch {
        await writeFile(clangdPath, `CompileFlags:\n${newDirective}\n`);
        return true;
    }

    const match = content.match(/^(\s*)CompilationDatabase:\s*(.*)$/m);
    if (match && match[2].trim() === dbPath) {
        return false;
    }

    let updated: string;
    if (match) {
        updated = content.replace(/^(\s*)CompilationDatabase:.*$/m, newDirective);
    } else if (/^CompileFlags\s*:/m.test(content)) {
        updated = content.replace(/^(CompileFlags\s*:.*?)$/m, `$1\n${newDirective}`);
    } else {
        updated = content.trimEnd() + '\n\nCompileFlags:\n' + newDirective + '\n';
    }

    await writeFile(clangdPath, updated);
    return true;
}

export function deactivate() {}
