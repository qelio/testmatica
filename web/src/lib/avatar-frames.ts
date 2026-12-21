export const frameSize = 128;
export const frameCount = 30;

// Пустой кадр заменяем предыдущим видимым, а в начале ленты — первым видимым.
// У обычных прозрачных GIF сохраняем альфа-канал и длительность каждого кадра.
export function repairFrames(ctx: CanvasRenderingContext2D) {
  const { data } = ctx.getImageData(0, 0, frameSize, frameSize * frameCount);
  const stride = frameSize * frameSize * 4;
  const visible = Array.from({ length: frameCount }, (_, i) => {
    for (let j = i * stride + 3; j < (i + 1) * stride; j += 4) {
      if (data[j]) return true;
    }
    return false;
  });
  let source = visible.indexOf(true);
  if (source < 0) return null;
  visible.forEach((ok, i) => {
    if (ok) source = i;
    else ctx.drawImage(ctx.canvas, 0, source * frameSize, frameSize, frameSize,
      0, i * frameSize, frameSize, frameSize);
  });
  return visible.includes(false);
}
