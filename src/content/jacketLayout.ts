/** Prefer the least used palette shade among visible books with a generated cover. */
export function suggestJacketColor(
  books: readonly { coverUri?: string | null; coverColor: string }[],
  palette: readonly {coverColor: string}[]
): string {
  const counts = new Map<string, number>();
  for (const book of books) {
    if (book.coverUri) continue;
    const color = book.coverColor.toLowerCase();
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  let best = '#2A6F68';
  let score = Infinity;
  for (const option of palette) {
    const frequency = counts.get(option.coverColor.toLowerCase()) ?? 0;
    if (frequency < score) {
      best = option.coverColor;
      score = frequency;
    }
  }
  return best;
}

/** Keep the source aspect ratio and avoid upscaling small artwork. */
export function jacketFrames(width: number, height: number) {
  const w = Math.min(width, Math.round(height * 0.72));
  const h = Math.min(height, Math.round(width / 0.72));
  const dx = width - w;
  const dy = height - h;
  const labels = dx > width * 0.08 ? ['偏左', '居中', '偏右'] :
    dy > height * 0.08 ? ['偏上', '居中', '偏下'] : ['居中'];
  return labels.map((label, index) => {
    const t = label === '居中' ? 0.5 : index ? 0.85 : 0.15;
    return { label, crop: { originX: Math.floor(dx * t), originY: Math.floor(dy * t), width: w, height: h } };
  });
}
