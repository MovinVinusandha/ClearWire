import type { Period } from "./history";

export type DetailRange = { period: Period; follow: boolean };
export type RangePart = "start" | "end" | "band";

export const clock = () => Math.floor(Date.now() / 1000);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function availablePeriod(parent: Period, now: number): Period {
  return { from: parent.from, to: clamp(now, parent.from + 1, parent.to) };
}

export function detailPeriod(parent: Period, detail: DetailRange | null): Period {
  if (!detail) return parent;
  if (detail.follow) {
    return { from: Math.max(parent.from, parent.to - (detail.period.to - detail.period.from)), to: parent.to };
  }
  const from = clamp(detail.period.from, parent.from, parent.to - 1);
  return { from, to: clamp(detail.period.to, from + 1, parent.to) };
}

export function shiftRange(parent: Period, selection: Period, part: RangePart, delta: number): Period {
  const { from, to } = selection;
  switch (part) {
    case "start": return { from: clamp(from + delta, parent.from, to - 1), to };
    case "end": return { from, to: clamp(to + delta, from + 1, parent.to) };
    case "band": {
      const shift = clamp(delta, parent.from - from, parent.to - to);
      return { from: from + shift, to: to + shift };
    }
  }
}
