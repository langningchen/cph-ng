import type { CompanionProblem } from '@cph-ng/core';
import { cryptoMock } from '@t/infrastructure/node/cryptoMock';
import { createFileSystemMock } from '@t/infrastructure/node/fileSystemMock';
import { pathMock } from '@t/infrastructure/node/pathMock';
import { loggerMock } from '@t/infrastructure/vscode/loggerMock';
import { translatorMock } from '@t/infrastructure/vscode/translatorMock';
import { mock } from '@t/mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockProxy } from 'vitest-mock-extended';
import { Uri } from 'vscode';
import type { IProblemRepository } from '@/application/ports/problems/IProblemRepository';
import type { IProblemService } from '@/application/ports/problems/IProblemService';
import type { IActiveProblemCoordinator } from '@/application/ports/services/IActiveProblemCoordinator';
import type { ITemplateRenderer } from '@/application/ports/services/ITemplateRenderer';
import type { IUserScriptService } from '@/application/ports/services/IUserScriptService';
import type { IUi } from '@/application/ports/vscode/IUi';
import type { IWorkspace } from '@/application/ports/vscode/IWorkspace';
import { ImportCompanionProblems } from '@/application/useCases/companion/ImportCompanionProblems';

vi.mock('vscode', () => ({
  // biome-ignore lint/style/useNamingConvention: vscode module namespace
  Uri: {
    file: (path: string) => ({ scheme: 'file', path, fsPath: path }),
  },
}));

const problem: CompanionProblem = {
  name: 'A. Sum',
  group: 'Example Contest',
  url: 'https://example.com/problems/a',
  interactive: false,
  memoryLimit: 256,
  timeLimit: 1000,
  tests: [{ input: '1 2\n', output: '3\n' }],
  testType: 'single',
  input: { type: 'stdin' },
  output: { type: 'stdout' },
  languages: { java: { mainClass: 'Main', taskClass: '' } },
  batch: { id: '00000000-0000-0000-0000-000000000000', size: 1 },
};

describe('ImportCompanionProblems', () => {
  let useCase: ImportCompanionProblems;
  let fileSystemMock: ReturnType<typeof createFileSystemMock>['fileSystemMock'];
  let repoMock: MockProxy<IProblemRepository>;
  let problemServiceMock: MockProxy<IProblemService>;
  let templateRendererMock: MockProxy<ITemplateRenderer>;
  let uiMock: MockProxy<IUi>;
  let userScriptMock: MockProxy<IUserScriptService>;
  let workspaceMock: MockProxy<IWorkspace>;
  let coordinatorMock: MockProxy<IActiveProblemCoordinator>;

  beforeEach(() => {
    fileSystemMock = createFileSystemMock().fileSystemMock;
    repoMock = mock<IProblemRepository>();
    problemServiceMock = mock<IProblemService>();
    templateRendererMock = mock<ITemplateRenderer>();
    uiMock = mock<IUi>();
    userScriptMock = mock<IUserScriptService>();
    workspaceMock = mock<IWorkspace>();
    coordinatorMock = mock<IActiveProblemCoordinator>();

    repoMock.loadByPath.mockResolvedValue(null);
    problemServiceMock.save.mockResolvedValue();
    templateRendererMock.render.mockResolvedValue('// solution\n');
    uiMock.focusWindow.mockResolvedValue();
    uiMock.openFile.mockImplementation(() => {});
    uiMock.alert.mockResolvedValue(undefined);
    userScriptMock.resolvePaths.mockResolvedValue(['/workspace/a.cpp']);
    workspaceMock.getWorkspaceFolders.mockReturnValue([
      { index: 0, name: 'workspace', uri: Uri.file('/workspace') },
    ]);
    coordinatorMock.onActiveEditorChanged.mockResolvedValue();
    coordinatorMock.dispatchFullData.mockResolvedValue();

    useCase = new ImportCompanionProblems(
      cryptoMock,
      fileSystemMock,
      loggerMock,
      pathMock,
      repoMock,
      problemServiceMock,
      templateRendererMock,
      translatorMock,
      uiMock,
      userScriptMock,
      workspaceMock,
      coordinatorMock,
    );
  });

  it('waits for the window to be focused before resolving import paths', async () => {
    let finishFocus: () => void = () => {};
    uiMock.focusWindow.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishFocus = resolve;
        }),
    );

    const importing = useCase.exec([problem]);

    expect(uiMock.focusWindow).toHaveBeenCalledOnce();
    expect(userScriptMock.resolvePaths).not.toHaveBeenCalled();
    expect(fileSystemMock.mkdir).not.toHaveBeenCalled();

    finishFocus();
    await importing;

    expect(userScriptMock.resolvePaths).toHaveBeenCalledWith(
      [problem],
      [{ index: 0, name: 'workspace', path: '/workspace' }],
    );
  });

  it('focuses once for a batch while importing all problems and their sample data', async () => {
    const secondProblem: CompanionProblem = { ...problem, name: 'B. Sum' };
    userScriptMock.resolvePaths.mockResolvedValue(['/workspace/a.cpp', '/workspace/b.cpp']);

    await useCase.exec([problem, secondProblem]);

    expect(uiMock.focusWindow).toHaveBeenCalledOnce();
    expect(problemServiceMock.save).toHaveBeenCalledTimes(2);
    const saved = problemServiceMock.save.mock.calls[0][0];
    expect(saved.name).toBe(problem.name);
    expect(saved.url).toBe(problem.url);
    expect(saved.overrides).toEqual({
      timeLimitMs: 1000,
      memoryLimitMb: 256,
      compiler: null,
      compilerArgs: null,
      interpreter: null,
      interpreterArgs: null,
    });
    expect(saved.testcaseOrder).toHaveLength(1);
    const testcase = saved.getTestcase(saved.testcaseOrder[0]);
    expect(testcase.stdin.data).toBe('1 2\n');
    expect(testcase.answer.data).toBe('3\n');
    expect(await fileSystemMock.readFile('/workspace/a.cpp')).toBe('// solution\n');
    expect(await fileSystemMock.readFile('/workspace/b.cpp')).toBe('// solution\n');
    expect(repoMock.loadByPath).toHaveBeenCalledWith('/workspace/a.cpp');
    expect(repoMock.loadByPath).toHaveBeenCalledWith('/workspace/b.cpp');
    expect(uiMock.openFile).toHaveBeenCalledOnce();
    expect(uiMock.openFile).toHaveBeenCalledWith(Uri.file('/workspace/a.cpp'));
    expect(coordinatorMock.onActiveEditorChanged).toHaveBeenCalledOnce();
    expect(coordinatorMock.dispatchFullData).toHaveBeenCalledOnce();
  });

  it('does not focus the window for an empty batch', async () => {
    await useCase.exec([]);

    expect(uiMock.focusWindow).not.toHaveBeenCalled();
    expect(userScriptMock.resolvePaths).not.toHaveBeenCalled();
    expect(problemServiceMock.save).not.toHaveBeenCalled();
    expect(uiMock.alert).toHaveBeenCalledWith(
      'warn',
      'No problems were received from Companion. Nothing to import.',
    );
  });

  it('does not create files when path selection is cancelled after focusing', async () => {
    userScriptMock.resolvePaths.mockResolvedValue(undefined);

    await useCase.exec([problem]);

    expect(uiMock.focusWindow).toHaveBeenCalledOnce();
    expect(fileSystemMock.mkdir).not.toHaveBeenCalled();
    expect(fileSystemMock.safeWriteFile).not.toHaveBeenCalled();
    expect(problemServiceMock.save).not.toHaveBeenCalled();
    expect(uiMock.openFile).not.toHaveBeenCalled();
    expect(coordinatorMock.onActiveEditorChanged).not.toHaveBeenCalled();
  });

  it('preserves an existing source file when importing sample data', async () => {
    await fileSystemMock.safeWriteFile('/workspace/a.cpp', '// existing solution\n');

    await useCase.exec([problem]);

    expect(await fileSystemMock.readFile('/workspace/a.cpp')).toBe('// existing solution\n');
    expect(templateRendererMock.render).not.toHaveBeenCalled();
    expect(problemServiceMock.save).toHaveBeenCalledOnce();
    expect(uiMock.openFile).toHaveBeenCalledWith(Uri.file('/workspace/a.cpp'));
  });
});
