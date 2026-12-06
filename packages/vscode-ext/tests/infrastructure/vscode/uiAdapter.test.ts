import { pathMock } from '@t/infrastructure/node/pathMock';
import { loggerMock } from '@t/infrastructure/vscode/loggerMock';
import { settingsMock } from '@t/infrastructure/vscode/settingsMock';
import { translatorMock } from '@t/infrastructure/vscode/translatorMock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Uri } from 'vscode';
import { UiAdapter } from '@/infrastructure/vscode/uiAdapter';

const vscodeMock = vi.hoisted(() => ({
  commands: {
    getCommands: vi.fn(),
    executeCommand: vi.fn(),
  },
  env: {
    uriScheme: 'vscode',
    asExternalUri: vi.fn(),
    openExternal: vi.fn(),
  },
  window: { state: { focused: false } },
}));

vi.mock('vscode', () => ({
  ...vscodeMock,
  // biome-ignore lint/style/useNamingConvention: vscode module namespace
  Uri: { from: (components: unknown) => components },
}));

describe('UiAdapter.focusWindow', () => {
  let ui: UiAdapter;
  const externalUri = Uri.from({
    scheme: 'vscode',
    path: 'extension',
    query: 'windowId=7',
  });

  beforeEach(() => {
    vscodeMock.env.uriScheme = 'vscode';
    vscodeMock.window.state.focused = false;
    vscodeMock.commands.getCommands.mockReset().mockResolvedValue([]);
    vscodeMock.commands.executeCommand.mockReset().mockResolvedValue(undefined);
    vscodeMock.env.asExternalUri.mockReset().mockResolvedValue(externalUri);
    vscodeMock.env.openExternal.mockReset().mockResolvedValue(true);
    ui = new UiAdapter(loggerMock, pathMock, translatorMock, settingsMock);
  });

  it('uses the native focus command when it is available', async () => {
    vscodeMock.commands.getCommands.mockResolvedValue(['workbench.action.focusWindow']);

    await ui.focusWindow();

    expect(vscodeMock.commands.executeCommand).toHaveBeenCalledExactlyOnceWith(
      'workbench.action.focusWindow',
    );
    expect(vscodeMock.env.asExternalUri).not.toHaveBeenCalled();
    expect(vscodeMock.env.openExternal).not.toHaveBeenCalled();
  });

  it.each(['vscode', 'vscode-insiders'])(
    'uses the permission-free %s route on older versions, resolved to the receiving window',
    async (scheme) => {
      vscodeMock.env.uriScheme = scheme;

      await ui.focusWindow();

      expect(vscodeMock.env.asExternalUri).toHaveBeenCalledWith({
        scheme,
        path: 'extension',
      });
      expect(vscodeMock.env.openExternal).toHaveBeenCalledExactlyOnceWith(externalUri);
      expect(vscodeMock.commands.executeCommand).not.toHaveBeenCalled();
    },
  );

  it('does not open an external URI when the window is already focused', async () => {
    vscodeMock.window.state.focused = true;

    await ui.focusWindow();

    expect(vscodeMock.commands.getCommands).not.toHaveBeenCalled();
    expect(vscodeMock.env.asExternalUri).not.toHaveBeenCalled();
    expect(vscodeMock.env.openExternal).not.toHaveBeenCalled();
  });

  it('allows importing to continue when the native focus command fails', async () => {
    const error = new Error('Cannot focus window');
    vscodeMock.commands.getCommands.mockResolvedValue(['workbench.action.focusWindow']);
    vscodeMock.commands.executeCommand.mockRejectedValue(error);

    await expect(ui.focusWindow()).resolves.toBeUndefined();

    expect(loggerMock.warn).toHaveBeenCalledWith('Failed to focus window', error);
  });

  it('allows importing to continue when URI resolution fails', async () => {
    const error = new Error('URI resolution failed');
    vscodeMock.env.asExternalUri.mockRejectedValue(error);

    await expect(ui.focusWindow()).resolves.toBeUndefined();

    expect(vscodeMock.env.openExternal).not.toHaveBeenCalled();
    expect(loggerMock.warn).toHaveBeenCalledWith('Failed to focus window', error);
  });

  it('allows importing to continue when opening the window fails', async () => {
    const error = new Error('Cannot open external URI');
    vscodeMock.env.openExternal.mockRejectedValue(error);

    await expect(ui.focusWindow()).resolves.toBeUndefined();

    expect(loggerMock.warn).toHaveBeenCalledWith('Failed to focus window', error);
  });

  it('logs an unsuccessful open without blocking the import', async () => {
    vscodeMock.env.openExternal.mockResolvedValue(false);

    await expect(ui.focusWindow()).resolves.toBeUndefined();

    expect(loggerMock.warn).toHaveBeenCalledWith('Could not focus window');
  });
});
