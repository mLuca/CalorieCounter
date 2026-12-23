import { beforeEach, describe, expect, it, vi } from 'vitest';

const plugin = vi.hoisted(() => ({ chooseDestination: vi.fn(), write: vi.fn() }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' },
  registerPlugin: () => plugin,
}));

import { NativeAndroidBackupFileService, WebBackupFileService } from '../backupFileService';

describe('saving a backup file', () => {
  beforeEach(() => vi.resetAllMocks());

  it('on Android sends the contents only after a destination was chosen', async () => {
    const service = new NativeAndroidBackupFileService();
    plugin.chooseDestination.mockResolvedValue({ chosen: true });

    expect(await service.save('backup.json', 'contents')).toBe('saved');
    // Large arguments of the call that opens the dialog would crash the app
    expect(plugin.chooseDestination).toHaveBeenCalledWith({ fileName: 'backup.json' });
    expect(plugin.write).toHaveBeenCalledWith({ contents: 'contents' });
  });

  it('on Android writes nothing after cancelling, and reports a failed write', async () => {
    const service = new NativeAndroidBackupFileService();
    plugin.chooseDestination.mockResolvedValue({ chosen: false });
    expect(await service.save('backup.json', 'contents')).toBe('cancelled');
    expect(plugin.write).not.toHaveBeenCalled();

    plugin.chooseDestination.mockResolvedValue({ chosen: true });
    plugin.write.mockRejectedValue(new Error('disk full'));
    await expect(service.save('backup.json', 'contents')).rejects.toThrow('disk full');
  });

  it('on the web starts a download with the file name', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:backup');
    URL.revokeObjectURL = vi.fn();
    let download = '';
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        download = `${this.download} ${this.href}`;
      });

    expect(await new WebBackupFileService().save('backup.json', 'contents')).toBe('started');
    expect(download).toBe('backup.json blob:backup');
    expect(document.querySelector('a')).toBeNull();
    click.mockRestore();
  });
});
