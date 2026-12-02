export async function compressImageToDataUrl(
  file: File,
  maxSizePx = 160
): Promise<string> {
  const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  if (!allowed.includes(file.type)) {
    throw new Error('Поддерживаются только изображения PNG, JPG, WebP или GIF');
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Не удалось прочитать изображение'));
      el.src = bitmapUrl;
    });

    const scale = Math.min(1, maxSizePx / Math.max(img.width, img.height, 1));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Не удалось обработать изображение');

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    // Preserve alpha as PNG if input was PNG/WebP/GIF, otherwise JPEG
    const outMime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const dataUrl =
      outMime === 'image/jpeg'
        ? canvas.toDataURL('image/jpeg', 0.86)
        : canvas.toDataURL('image/png');

    if (dataUrl.length > 260_000) {
      return canvas.toDataURL('image/webp', 0.82);
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}
