import { calendarColumns, calendarScales, calendarStart, elapsedCalendarColumns, type CalendarScale } from "./calendar";
import { ALL, type Period } from "./history";
import { availablePeriod, clock } from "./timeRange";

export type CalendarSelection = { scale: CalendarScale; anchor: number | null };
export const calendarKey = "traffic-monitor.calendar";
const initial: CalendarSelection = { scale: "hour", anchor: null };

export function readCalendar(): CalendarSelection {
  try {
    const saved = JSON.parse(localStorage.getItem(calendarKey) ?? "null") as CalendarSelection | null;
    if (saved && calendarScales.includes(saved.scale) &&
        (saved.anchor === null || Number.isSafeInteger(saved.anchor) && saved.anchor >= 0 && saved.anchor <= clock())) {
      return saved;
    }
  } catch {
    // A missing or invalid preference opens on the current hour.
  }
  return initial;
}

export function calendarFrame(scale: CalendarScale, from: number) {
  const columns = calendarColumns(scale, from);
  return { columns, parent: { from, to: columns[columns.length - 1].to } };
}

export function calendarRequest(parent: Period, columns: Period[]) {
  const period = availablePeriod(parent, clock());
  return {
    period, target: ALL, parentScope: true, appUsageSpan: null,
    calendar: elapsedCalendarColumns(columns, period),
  };
}

export function calendarAnchor(selection: CalendarSelection, now: number) {
  return calendarStart(selection.scale, selection.anchor ?? now);
}
