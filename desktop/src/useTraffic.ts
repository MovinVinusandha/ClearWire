import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { readError, readHistory, type History, type Period, type ReadError, type Target } from "./history";

export type TrafficRange = { seconds: number } | { period: Period | null; live?: boolean };
export type TrafficRequest = { range: TrafficRange; target: Target; calendar: Period[]; appUsageSpan: number | null };
type Outcome = { data: History } | { error: ReadError };

export const defaultWindowSeconds = 5 * 60;
const pollMilliseconds = 1000;

export function recentPeriod(seconds: number): Period {
  const end = Math.floor(Date.now() / 1000) + 1;
  const from = Math.max(0, end - seconds);
  return { from, to: from + seconds };
}

export function displayedPeriod(range: TrafficRange, now = Math.floor(Date.now() / 1000) + 1): Period | null {
  if ("seconds" in range) return { from: Math.max(0, now - range.seconds), to: now };
  if (range.live && range.period) {
    return { from: range.period.from, to: Math.max(range.period.from + 1, Math.min(range.period.to, now)) };
  }
  return range.period;
}

export function useTraffic(request: TrafficRequest, showMap: boolean) {
  const inFlight = useRef<Promise<Outcome> | null>(null);
  const [result, setResult] = useState<{ request: TrafficRequest; outcome: Outcome }>();
  const [lastData, setLastData] = useState<{ data: History; request: TrafficRequest }>();
  const refreshFocus = useRef<{ element: HTMLElement; pane: HTMLElement | null }>(null);

  useLayoutEffect(() => {
    const focus = refreshFocus.current;
    refreshFocus.current = null;
    if (result?.request === request && focus && document.activeElement === document.body) {
      (focus.element.isConnected ? focus.element : focus.pane)?.focus({ preventScroll: true });
    }
  }, [request, result]);

  useEffect(() => {
    const { range } = request;
    let active = true;
    let refreshing = false;
    let timer: ReturnType<typeof setTimeout>;

    async function load() {
      // Tauri reads cannot be cancelled. Let the old read finish before starting the latest one.
      if (inFlight.current) await inFlight.current;
      if (!active) return;

      const now = Math.floor(Date.now() / 1000) + 1;
      const period = displayedPeriod(range, now);
      const calendar = request.calendar.filter(({ from }) => from < now)
        .map(({ from, to }) => ({ from, to: Math.min(to, now) }));
      const read = readHistory({ path: null, period, target: request.target, calendar,
        appUsageSpan: request.appUsageSpan }).then(
        (data): Outcome => ({ data }),
        (error: unknown): Outcome => ({ error: readError(error) }),
      );
      inFlight.current = read;
      const outcome = await read;
      inFlight.current = null;
      if (!active) return;

      const focused = document.activeElement;
      if (refreshing && focused instanceof HTMLElement && focused !== document.body) {
        refreshFocus.current = { element: focused, pane: focused.closest("[data-refresh-focus]") };
      }
      setResult({ request, outcome });
      if ("data" in outcome) setLastData({ data: outcome.data, request });
      refreshing = true;
      timer = setTimeout(load, pollMilliseconds);
    }

    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [request]);

  const outcome = result?.request === request ? result.outcome : undefined;
  const history = outcome && "data" in outcome ? outcome.data : undefined;
  const error = outcome && "error" in outcome ? outcome.error : undefined;
  const previous = !outcome || (error && lastData?.request === request) ? lastData : undefined;
  return {
    history: history ?? (previous?.request.range === request.range &&
      (showMap || previous.request.appUsageSpan === request.appUsageSpan) &&
      previous.request.target === request.target ? previous.data : undefined),
    calendar: history?.calendar ?? (lastData && lastData.request.calendar[0] === request.calendar[0] &&
      lastData.request.calendar.length <= request.calendar.length &&
      lastData.request.target === request.target ? lastData.data.calendar : undefined),
    shown: history ?? previous?.data,
    error,
    pending: !outcome,
  };
}
