import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';

/** Saves a backup and describes the result, for every page that offers one. */
export function useBackupSaver() {
  const { t } = useTranslation();
  const { saveBackup, playSound } = useApp();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const result = await saveBackup();
      if (result !== 'cancelled') {
        playSound('save');
        setMessage({
          kind: 'success',
          text: t(result === 'saved' ? 'backup.saved' : 'backup.downloadStarted'),
        });
      }
    } catch {
      playSound('error');
      setMessage({ kind: 'error', text: t('backup.saveFailed') });
    } finally {
      setSaving(false);
    }
  };

  return { save, saving, message };
}
