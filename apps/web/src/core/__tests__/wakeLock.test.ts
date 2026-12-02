import React from 'react';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useScreenWakeLock } from '../wakeLock';

function WakeLockHarness({ active }: { active: boolean }) {
  useScreenWakeLock(active);
  return null;
}

describe('useScreenWakeLock (Web PWA + Native Android bridge)', () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).AndroidWakeLock;
    delete (navigator as unknown as Record<string, unknown>).wakeLock;
  });

  it('acquires both native AndroidWakeLock and navigator.wakeLock when active and releases on deactivate', async () => {
    const setKeepScreenOn = vi.fn();
    (window as unknown as Record<string, unknown>).AndroidWakeLock = { setKeepScreenOn };

    const release = vi.fn().mockResolvedValue(undefined);
    const request = vi.fn().mockResolvedValue({ released: false, release });
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request },
      configurable: true,
    });

    const { rerender, unmount } = render(React.createElement(WakeLockHarness, { active: true }));
    await Promise.resolve();

    expect(setKeepScreenOn).toHaveBeenCalledWith(true);
    expect(request).toHaveBeenCalledWith('screen');

    rerender(React.createElement(WakeLockHarness, { active: false }));
    await Promise.resolve();

    expect(setKeepScreenOn).toHaveBeenLastCalledWith(false);
    expect(release).toHaveBeenCalledTimes(1);

    unmount();
  });
});
