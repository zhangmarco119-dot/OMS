/**
 * Prepares uploaded procurement order screenshots (including ultra-tall
 * 门店管家 long screenshots with 20-40 stacked product rows) for Vision AI
 * by scaling width cleanly and slicing tall images into overlapping horizontal
 * strips so text stays crisp and nothing gets cut across slice borders.
 */

const MAX_TARGET_WIDTH = 960;
const SLICE_HEIGHT = 1350;
const SLICE_OVERLAP = 150;
const MAX_SLICES = 12;
const JPEG_QUALITY = 0.82;

const readFileAsDataUrl = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('读取图片文件失败，请重试。'));
  reader.onload = () => {
    if (typeof reader.result === 'string') resolve(reader.result);
    else reject(new Error('图片内容格式无效。'));
  };
  reader.readAsDataURL(file);
});

const loadHtmlImage = (src: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('无法解码图片，请确认上传的是 JPG/PNG/WebP 截图。'));
  img.src = src;
});

export interface SlicedProcurementImage {
  dataUrls: string[];
  originalHeight: number;
  originalWidth: number;
  sliceCount: number;
}

export const sliceProcurementScreenshot = async (file: File): Promise<SlicedProcurementImage> => {
  if (!file.type.startsWith('image/')) {
    throw new Error('请上传订单截图图片文件（JPG/PNG/WebP）。');
  }
  const sourceDataUrl = await readFileAsDataUrl(file);
  if (typeof document === 'undefined') {
    return {
      dataUrls: [sourceDataUrl],
      originalHeight: 0,
      originalWidth: 0,
      sliceCount: 1,
    };
  }

  const img = await loadHtmlImage(sourceDataUrl);
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  if (!naturalW || !naturalH) {
    return {
      dataUrls: [sourceDataUrl],
      originalHeight: naturalH,
      originalWidth: naturalW,
      sliceCount: 1,
    };
  }

  const scale = naturalW > MAX_TARGET_WIDTH ? MAX_TARGET_WIDTH / naturalW : 1;
  const scaledW = Math.max(1, Math.round(naturalW * scale));
  const scaledH = Math.max(1, Math.round(naturalH * scale));

  // Normal single-screen screenshot
  if (scaledH <= SLICE_HEIGHT + 220) {
    const canvas = document.createElement('canvas');
    canvas.width = scaledW;
    canvas.height = scaledH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { dataUrls: [sourceDataUrl], originalHeight: naturalH, originalWidth: naturalW, sliceCount: 1 };
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, scaledW, scaledH);
    ctx.drawImage(img, 0, 0, scaledW, scaledH);
    return {
      dataUrls: [canvas.toDataURL('image/jpeg', JPEG_QUALITY)],
      originalHeight: naturalH,
      originalWidth: naturalW,
      sliceCount: 1,
    };
  }

  // Ultra-tall long screenshot (e.g., 门店管家 27+ items): slice vertically with overlap
  const step = Math.max(300, SLICE_HEIGHT - SLICE_OVERLAP);
  const estimatedSlices = Math.ceil(Math.max(1, scaledH - SLICE_OVERLAP) / step);
  const effectiveSliceHeight = estimatedSlices > MAX_SLICES
    ? Math.ceil((scaledH + SLICE_OVERLAP * (MAX_SLICES - 1)) / MAX_SLICES)
    : SLICE_HEIGHT;
  const effectiveStep = Math.max(300, effectiveSliceHeight - SLICE_OVERLAP);

  const dataUrls: string[] = [];
  for (let y = 0; y < scaledH && dataUrls.length < MAX_SLICES; y += effectiveStep) {
    const h = Math.min(effectiveSliceHeight, scaledH - y);
    if (h < 120 && dataUrls.length > 0) break;

    const srcY = y / scale;
    const srcH = h / scale;
    const canvas = document.createElement('canvas');
    canvas.width = scaledW;
    canvas.height = Math.max(1, Math.round(h));
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, srcY, naturalW, srcH, 0, 0, canvas.width, canvas.height);
    dataUrls.push(canvas.toDataURL('image/jpeg', JPEG_QUALITY));
    if (y + h >= scaledH) break;
  }

  return {
    dataUrls: dataUrls.length > 0 ? dataUrls : [sourceDataUrl],
    originalHeight: naturalH,
    originalWidth: naturalW,
    sliceCount: Math.max(1, dataUrls.length),
  };
};
