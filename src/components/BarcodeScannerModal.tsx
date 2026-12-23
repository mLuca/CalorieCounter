import React, { useEffect, useId, useRef, useState } from 'react';
import { Camera, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHardwareBackButton } from '../context/AppContext';
import { useLatestRef } from '../hooks/useLatestRef';
import { sanitizeBarcode } from '../services/foodFinder';

export interface BarcodeScannerModalProps {
  open: boolean;
  onDetected: (barcode: string) => void;
  onClose: () => void;
}

interface CameraScanner {
  stop: () => Promise<void>;
}

/**
 * Stops the camera if it is running. `html5-qrcode` throws synchronously (instead of
 * rejecting) when the camera never started or is still starting, so both paths are handled.
 * `clear()` is deliberately not called: React removes the container anyway, and because it
 * looks the container up by ID, it could empty the one of a scanner reopened meanwhile.
 */
function releaseScanner(scanner: CameraScanner): void {
  try {
    scanner.stop().catch(() => {
      // The scanner element is already gone; the camera itself has been stopped
    });
  } catch {
    // Not running: nothing to release
  }
}

/**
 * Cross-platform camera barcode scanner powered by `html5-qrcode`.
 * Supports EAN-13, EAN-8, UPC-A, UPC-E, and Code 128 in both desktop/mobile browsers
 * and Capacitor Android WebView, plus a manual barcode input fallback when camera
 * access is unavailable or denied.
 */
export function BarcodeScannerModal({
  open,
  onDetected,
  onClose,
}: BarcodeScannerModalProps) {
  const { t } = useTranslation();
  const rawId = useId();
  const readerElementId = `barcode-reader-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'unavailable'>(
    'starting',
  );
  const [manualCode, setManualCode] = useState('');
  const detectedRef = useRef(false);
  // Read through a ref so a new callback from the parent does not restart the camera
  const onDetectedRef = useLatestRef(onDetected);

  // Android Back button closes the barcode scanner and returns to add-meal-page
  useHardwareBackButton(onClose, open);

  useEffect(() => {
    if (!open) return;

    detectedRef.current = false;
    setCameraState('starting');
    setManualCode('');

    let cancelled = false;
    let scannerInstance: CameraScanner | null = null;

    // Dynamically import html5-qrcode so environments without camera APIs (e.g. jsdom)
    // degrade cleanly to the manual barcode input without crashing.
    const startCamera = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        if (!cancelled) setCameraState('unavailable');
        return;
      }

      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
        if (cancelled) return;

        const scanner = new Html5Qrcode(readerElementId, {
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.CODE_128,
          ],
          verbose: false,
        });
        scannerInstance = scanner;

        await scanner.start(
          { facingMode: 'environment' },
          {
            fps: 10,
            qrbox: { width: 250, height: 140 },
          },
          (decodedText) => {
            // A frame may still be decoded just after closing
            if (cancelled || detectedRef.current) return;
            const cleaned = sanitizeBarcode(decodedText);
            if (cleaned.length >= 4) {
              detectedRef.current = true;
              onDetectedRef.current(cleaned);
            }
          },
          () => {
            // Frame decode miss is expected while aiming the camera; ignore quietly
          },
        );

        if (cancelled) {
          // Permission was granted after the scanner was closed: turn the camera off again
          releaseScanner(scanner);
          return;
        }
        setCameraState('active');
      } catch {
        if (!cancelled) {
          setCameraState('unavailable');
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      if (scannerInstance) releaseScanner(scannerInstance);
    };
  }, [open, readerElementId, onDetectedRef]);

  if (!open) return null;

  const handleManualSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = sanitizeBarcode(manualCode);
    if (cleaned.length >= 4) {
      onDetected(cleaned);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="barcode-scanner-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Camera className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <h2
              id="barcode-scanner-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {t('scanner.title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5">
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
            {t('scanner.instruction')}
          </p>

          <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-950 dark:border-slate-800">
            <div id={readerElementId} className="min-h-48 w-full" />
            {cameraState === 'starting' && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 text-sm text-slate-200">
                {t('scanner.startingCamera')}
              </div>
            )}
            {cameraState === 'unavailable' && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-900/95 p-5 text-center text-sm text-slate-300">
                {t('scanner.cameraUnavailable')}
              </div>
            )}
          </div>

          <form onSubmit={handleManualSubmit} className="mt-4">
            <label
              htmlFor="manual-barcode-input"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              {t('scanner.manualLabel')}
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="manual-barcode-input"
                type="text"
                inputMode="numeric"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder={t('scanner.manualPlaceholder')}
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={sanitizeBarcode(manualCode).length < 4}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Search className="h-4 w-4" />
                {t('scanner.lookupButton')}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
