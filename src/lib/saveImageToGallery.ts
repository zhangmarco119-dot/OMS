const DOWNLOAD_URL_LIFETIME_MS = 60_000;

export interface SaveImageOptions {
  /** Hint Android native WebView bridge to save into the phone's Pictures/StoreHub gallery. */
  preferGallery?: boolean;
}

export const isAndroidAppBridgeAvailable = () => (
  typeof window !== 'undefined'
  && Boolean((window as unknown as { StoreHubDownloads?: { postMessage?: unknown } }).StoreHubDownloads?.postMessage)
);

export const canShareImageFiles = () => {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof File === 'undefined') {
    return false;
  }
  if (typeof navigator.canShare !== 'function') return false;
  try {
    const probe = new File([''], 'probe.png', { type: 'image/png' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
};

/**
 * Triggers image save via an attached anchor download (intercepted by Android WebView
 * downloads.js -> MediaStore Gallery on Android 10+, or browser file download on desktop/web).
 */
export const saveBlobImage = (blob: Blob, fileName: string, options: SaveImageOptions = {}) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  if (options.preferGallery) {
    link.setAttribute('data-save-to-gallery', 'true');
  }
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
};

/**
 * Invokes the OS native share sheet with the PNG file (allows direct "Save to Photos / 相册"
 * or forwarding straight to WeChat on iOS Safari and modern mobile browsers).
 * Returns false if the user cancelled sharing.
 */
export const shareBlobImage = async (blob: Blob, fileName: string, title: string): Promise<boolean> => {
  if (!canShareImageFiles()) {
    throw new Error('当前浏览器不支持系统分享图片，请点击直接保存或长按图片保存到相册。');
  }
  const file = new File([blob], fileName, { type: blob.type || 'image/png' });
  try {
    await navigator.share({ files: [file], title });
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return false;
    }
    throw error;
  }
};
