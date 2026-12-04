import { useEffect, useRef, useState } from "react";
import { readError, readHistory, type History, type HistoryRequest, type ReadError } from "./history";

type Outcome = { data: History } | { error: ReadError };
export type TrafficRead = () => Omit<HistoryRequest, "path">;

export function useTraffic(request: TrafficRead, poll = true, scope?: object) {
  const inFlight = useRef<Promise<Outcome> | null>(null);
  const [result, setResult] = useState<{ request: TrafficRead; scope?: object; data?: History; error?: ReadError }>();

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    async function load() {
      // Tauri reads cannot be cancelled. Let superseded reads finish before taking the latest request.
      if (inFlight.current) await inFlight.current;
      if (!active) return;

      const read = readHistory({ path: null, ...request() }).then(
        (data): Outcome => ({ data }),
        (error: unknown): Outcome => ({ error: readError(error) }),
      );
      inFlight.current = read;
      const outcome = await read;
      inFlight.current = null;
      if (!active) return;
      setResult((previous) => "data" in outcome
        ? { request, scope, data: outcome.data }
        : { request, scope, error: outcome.error, data: previous?.request === request ? previous.data : undefined });
      if (poll) timer = setTimeout(load, 1000);
    }

    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [request, poll, scope]);

  const current = result?.request === request ? result : undefined;
  return { data: current?.data, error: current?.error,
    previous: result?.scope === scope ? result?.data : undefined };
}
