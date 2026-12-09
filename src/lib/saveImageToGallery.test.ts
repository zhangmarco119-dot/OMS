import { afterEach, describe, expect, it, vi } from 'vitest';

import { saveBlobImage } from './saveImageToGallery';

describe('saveImageToGallery', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('attaches the anchor with data-save-to-gallery and keeps the blob URL alive for 60s', () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => 'blob:tax-card-1');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    let capturedDownload = '';
    let capturedGalleryFlag: string | null = null;
    let connectedOnClick = false;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      capturedDownload = this.download;
      capturedGalleryFlag = this.getAttribute('data-save-to-gallery');
      connectedOnClick = this.isConnected;
    });

    saveBlobImage(new Blob(['png'], { type: 'image/png' }), '报税卡片.png', { preferGallery: true });

    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(clickSpy).toHaveBeenCalledOnce();
    expect(connectedOnClick).toBe(true);
    expect(capturedDownload).toBe('报税卡片.png');
    expect(capturedGalleryFlag).toBe('true');
    expect(document.querySelector('a[download="报税卡片.png"]')).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(60_000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:tax-card-1');
  });
});
