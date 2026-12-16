/** shortcut: blended sticker price, not a vendor invoice. */
export function estimateUsd(model: string, tokens: number): number {
  const cheap = /mini|flash|haiku|instant|8b|:free|lite/i.test(model);
  const perMillion = cheap ? 0.4 : 8;
  return (tokens / 1_000_000) * perMillion;
}
