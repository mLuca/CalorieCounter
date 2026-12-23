import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * - `saved`: the file was written completely
 * - `started`: the browser took over the download; whether it succeeds is unknown
 */
export type BackupSaveResult = 'saved' | 'started' | 'cancelled';

/** Lets the user store a backup file outside the app. */
export interface BackupFileService {
  save(fileName: string, contents: string): Promise<BackupSaveResult>;
}

export class WebBackupFileService implements BackupFileService {
  async save(fileName: string, contents: string): Promise<BackupSaveResult> {
    const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Some browsers only start reading the file after the click has been handled
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return 'started';
  }
}

const NativeBackupFile = registerPlugin<{
  chooseDestination(options: { fileName: string }): Promise<{ chosen: boolean }>;
  write(options: { contents: string }): Promise<void>;
}>('BackupFile');

/**
 * Uses the "Save as" dialog of Android, because the WebView ignores downloads.
 *
 * The contents follow in a second call: Capacitor adds the arguments of a call that opens
 * another screen to the saved state of the app, which crashes above about 1 MB.
 */
export class NativeAndroidBackupFileService implements BackupFileService {
  async save(fileName: string, contents: string): Promise<BackupSaveResult> {
    const { chosen } = await NativeBackupFile.chooseDestination({ fileName });
    if (!chosen) return 'cancelled';
    await NativeBackupFile.write({ contents });
    return 'saved';
  }
}

export function createDefaultBackupFileService(): BackupFileService {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return new NativeAndroidBackupFileService();
  }
  return new WebBackupFileService();
}
