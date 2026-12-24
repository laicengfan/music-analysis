export interface NoteImageBounds {
  x: number;
  y: number;
  w: number;
  h: number;
  trimmed: boolean;
}

export interface PreparedNoteImage {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  bounds: NoteImageBounds;
}

/**
 * 在缩小的探测画布上查找透明 PNG 的紧凑非透明像素包围盒（即便是 4K 透明抠图也能极速完成）。
 */
export function findOpaqueBounds(bitmap: ImageBitmap, alphaThreshold = 16): NoteImageBounds {
  const maxProbe = 512;
  const scale = Math.min(1, maxProbe / Math.max(bitmap.width, bitmap.height));
  const pw = Math.max(1, Math.round(bitmap.width * scale));
  const ph = Math.max(1, Math.round(bitmap.height * scale));

  const probe = document.createElement('canvas');
  probe.width = pw;
  probe.height = ph;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { x: 0, y: 0, w: bitmap.width, h: bitmap.height, trimmed: false };
  }

  ctx.drawImage(bitmap, 0, 0, pw, ph);
  const { data } = ctx.getImageData(0, 0, pw, ph);

  let minX = pw;
  let minY = ph;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < ph; y++) {
    const rowOffset = y * pw * 4;
    for (let x = 0; x < pw; x++) {
      const a = data[rowOffset + x * 4 + 3];
      if (a > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  // 全透明或空图兜底返回原尺寸
  if (maxX < minX || maxY < minY) {
    return { x: 0, y: 0, w: bitmap.width, h: bitmap.height, trimmed: false };
  }

  const trimmed =
    minX > Math.ceil(pw * 0.02) ||
    minY > Math.ceil(ph * 0.02) ||
    maxX < Math.floor(pw * 0.98) ||
    maxY < Math.floor(ph * 0.98);

  if (!trimmed) {
    return { x: 0, y: 0, w: bitmap.width, h: bitmap.height, trimmed: false };
  }

  const inv = 1 / scale;
  const x = Math.max(0, Math.floor(minX * inv));
  const y = Math.max(0, Math.floor(minY * inv));
  const right = Math.min(bitmap.width, Math.ceil((maxX + 1) * inv));
  const bottom = Math.min(bitmap.height, Math.ceil((maxY + 1) * inv));
  return {
    x,
    y,
    w: Math.max(1, right - x),
    h: Math.max(1, bottom - y),
    trimmed: true,
  };
}

export async function prepareNoteImageSource(file: File): Promise<PreparedNoteImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择图片文件（PNG / JPG / WebP）');
  }
  const bitmap = await createImageBitmap(file);
  const bounds = findOpaqueBounds(bitmap);
  return {
    bitmap,
    width: bitmap.width,
    height: bitmap.height,
    bounds,
  };
}

/**
 * 将裁剪后的音符圆形头像渲染为清晰的 160x160 WebP DataURL：
 * - offsetX / offsetY 为相对圆心的归一化预览直径偏移
 * - zoom = 1 表示裁边后的主体短边刚好撑满圆形（cover 模式）
 */
export function renderCroppedNoteImageDataUrl(
  prepared: PreparedNoteImage,
  zoom: number,
  offsetX: number,
  offsetY: number,
  size = 160,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('浏览器不支持 Canvas 图片处理');
  }

  const { bitmap, bounds } = prepared;
  const baseScale = size / Math.min(bounds.w, bounds.h);
  const finalScale = baseScale * zoom;
  const drawW = bitmap.width * finalScale;
  const drawH = bitmap.height * finalScale;
  const subjectCenterX = (bounds.x + bounds.w / 2) * finalScale;
  const subjectCenterY = (bounds.y + bounds.h / 2) * finalScale;

  const dx = size / 2 - subjectCenterX + offsetX * size;
  const dy = size / 2 - subjectCenterY + offsetY * size;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, dx, dy, drawW, drawH);

  const webp = canvas.toDataURL('image/webp', 0.88);
  if (webp.startsWith('data:image/webp;base64,')) {
    return webp;
  }
  return canvas.toDataURL('image/png');
}
