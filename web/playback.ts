// Frame bounds are inclusive. Keep selections in seconds across rate switches.
export function clamp(n: number, a: number, b: number) {
  return Math.max(a, Math.min(b, n));
}
export function bounds(
  start: number,
  count: number,
  fps: number,
  rate: number,
  range: [number | null, number | null],
) {
  const first = Math.ceil((start * rate) / fps - 1e-7);
  const last = Math.max(
    first,
    Math.ceil(((start + count) * rate) / fps - 1e-7) - 1,
  );
  const lo =
    range[0] === null ? first : clamp(Math.round(range[0] * rate), first, last);
  const hi =
    range[1] === null ? last : clamp(Math.round(range[1] * rate), lo, last);
  return { first, last, lo, hi };
}
