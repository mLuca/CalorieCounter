import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Html5Qrcode } from 'html5-qrcode';
import '../../i18n';
import { BarcodeScannerModal } from '../BarcodeScannerModal';

/**
 * These tests run the real `html5-qrcode` library against a fake camera, because the
 * original crash came from how that library behaves when stopped too early.
 */
describe('BarcodeScannerModal', () => {
  const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  const noop = () => {};

  function mockCamera(getUserMedia: () => Promise<unknown>) {
    const mock = vi.fn(getUserMedia);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: mock },
    });
    return mock;
  }

  function fakeStream() {
    const stop = vi.fn();
    const tracks = [{ stop, getSettings: () => ({}) }];
    return {
      stop,
      stream: { getVideoTracks: () => [...tracks], removeTrack: () => tracks.pop() },
    };
  }

  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalMediaDevices) {
      Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
    } else {
      Reflect.deleteProperty(navigator, 'mediaDevices');
    }
  });

  it('closes without crashing after camera permission was denied', async () => {
    mockCamera(() => Promise.reject(new DOMException('denied', 'NotAllowedError')));
    const view = render(<BarcodeScannerModal open onDetected={noop} onClose={noop} />);
    await screen.findByText(/Kamera konnte nicht gestartet werden/, {}, { timeout: 5000 });

    expect(() =>
      view.rerender(<BarcodeScannerModal open={false} onDetected={noop} onClose={noop} />),
    ).not.toThrow();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('accepts a manual barcode after permission was denied', async () => {
    const user = userEvent.setup();
    const onDetected = vi.fn();
    mockCamera(() => Promise.reject(new DOMException('denied', 'NotAllowedError')));
    const view = render(<BarcodeScannerModal open onDetected={onDetected} onClose={noop} />);
    await screen.findByText(/Kamera konnte nicht gestartet werden/, {}, { timeout: 5000 });

    await user.type(screen.getByLabelText('Oder Barcode manuell eingeben'), '4008400404127');
    await user.click(screen.getByRole('button', { name: 'Suchen' }));
    expect(onDetected).toHaveBeenCalledWith('4008400404127');
    expect(() => view.unmount()).not.toThrow();
  });

  it('closes during the permission prompt and turns the camera off if it is allowed later', async () => {
    let allow: (stream: unknown) => void = noop;
    const getUserMedia = mockCamera(
      () =>
        new Promise((resolve) => {
          allow = resolve;
        }),
    );
    const { stop, stream } = fakeStream();
    const view = render(<BarcodeScannerModal open onDetected={noop} onClose={noop} />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled(), { timeout: 5000 });

    expect(() =>
      view.rerender(<BarcodeScannerModal open={false} onDetected={noop} onClose={noop} />),
    ).not.toThrow();

    await act(async () => allow(stream));
    await waitFor(() => expect(stop).toHaveBeenCalled());
  });

  it('ignores a barcode that is decoded just after closing', async () => {
    mockCamera(() => new Promise(() => {}));
    const start = vi
      .spyOn(Html5Qrcode.prototype, 'start')
      .mockImplementation(() => new Promise(() => {}));
    const onDetected = vi.fn();
    const view = render(<BarcodeScannerModal open onDetected={onDetected} onClose={noop} />);
    await waitFor(() => expect(start).toHaveBeenCalled(), { timeout: 5000 });
    const reportDecoded = start.mock.calls[0][2] as (text: string) => void;

    view.rerender(<BarcodeScannerModal open={false} onDetected={onDetected} onClose={noop} />);
    reportDecoded('4008400404127');
    expect(onDetected).not.toHaveBeenCalled();
  });

  it('does not restart the camera when the parent passes a new callback', async () => {
    const getUserMedia = mockCamera(() => new Promise(() => {}));
    const view = render(<BarcodeScannerModal open onDetected={() => {}} onClose={noop} />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1), { timeout: 5000 });

    view.rerender(<BarcodeScannerModal open onDetected={() => {}} onClose={noop} />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });
});
