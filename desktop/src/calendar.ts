import type { Period } from "./history";

export const calendarScales = ["hour", "day", "week", "month", "year"] as const;
export type CalendarScale = typeof calendarScales[number];

const local = (time: number) => new Date(time * 1000);
const timestamp = (date: Date) => date.getTime() / 1000;
export const samePeriod = (a: Period | null, b: Period) => a?.from === b.from && a.to === b.to;

export function calendarStart(scale: CalendarScale, time: number): number {
  const date = local(time);
  if (scale === "hour") {
    // Subtract elapsed minutes so the two occurrences of a repeated hour stay distinct.
    let start = time - date.getMinutes() * 60 - date.getSeconds();
    while (local(start).getTimezoneOffset() !== date.getTimezoneOffset()) start += 60;
    return start;
  }
  if (scale === "week") date.setDate(date.getDate() - (date.getDay() + 6) % 7);
  if (scale === "month" || scale === "year") date.setDate(1);
  if (scale === "year") date.setMonth(0);
  date.setHours(0, 0, 0, 0);
  return timestamp(date);
}

function nextHour(from: number) {
  const date = local(from);
  const offset = date.getTimezoneOffset();
  const next = from + (60 - date.getMinutes()) * 60;
  // Some zones shift by less than an hour. Split at that transition as well.
  if (local(next - 1).getTimezoneOffset() === offset) return next;
  for (let time = from + 60; time < next; time += 60) {
    if (local(time).getTimezoneOffset() !== offset) return time;
  }
  return next;
}

export function nextCalendarStart(scale: CalendarScale, from: number): number {
  if (scale === "hour") return nextHour(from);
  const date = local(from);
  if (scale === "year") date.setFullYear(date.getFullYear() + 1);
  else if (scale === "month") date.setMonth(date.getMonth() + 1);
  else date.setDate(date.getDate() + (scale === "week" ? 7 : 1));
  // Midnight itself can be skipped when a zone changes offset.
  date.setHours(0, 0, 0, 0);
  return timestamp(date);
}

export function calendarColumns(scale: CalendarScale, from: number): Period[] {
  const end = nextCalendarStart(scale, from);
  const columns: Period[] = [];
  for (let start = from; start < end;) {
    const to = Math.min(end, scale === "hour" ? start + (5 - local(start).getMinutes() % 5) * 60
      : nextCalendarStart(scale === "year" ? "month" : scale === "day" ? "hour" : "day", start));
    columns.push({ from: start, to });
    start = to;
  }
  return columns;
}

export function elapsedCalendarColumns(columns: Period[], period: Period): Period[] {
  return columns.filter(({ from }) => from < period.to)
    .map(({ from, to }) => ({ from, to: Math.min(to, period.to) }));
}

const dateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const monthLabel = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const yearLabel = new Intl.DateTimeFormat(undefined, { year: "numeric" });
const clockOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
const clockLabel = new Intl.DateTimeFormat(undefined, clockOptions);
const timeLabel = new Intl.DateTimeFormat(undefined, { ...clockOptions, timeZoneName: "shortOffset" });
const shortMonth = new Intl.DateTimeFormat(undefined, { month: "short" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dayNumber = new Intl.DateTimeFormat(undefined, { day: "numeric" });
const hourNumber = new Intl.DateTimeFormat(undefined, { hour: "2-digit", hourCycle: "h23" });
const minuteNumber = new Intl.NumberFormat(undefined, { minimumIntegerDigits: 2 });

export const scaleName = (scale: CalendarScale) => scale[0].toUpperCase() + scale.slice(1);
export const localDateLabel = (time: number) => dateLabel.format(local(time));
export const localTimeLabel = (time: number) => timeLabel.format(local(time));

export function localIntervalText(period: Period) {
  const { from, to } = period;
  const start = localDateLabel(from);
  const end = localDateLabel(to);
  if (start !== end) {
    return { from: `${start}, ${localTimeLabel(from)}`, to: `${end}, ${localTimeLabel(to)}` };
  }
  const sameOffset = local(from).getTimezoneOffset() === local(to).getTimezoneOffset();
  return {
    date: start,
    from: sameOffset ? clockLabel.format(local(from)) : localTimeLabel(from),
    to: localTimeLabel(to),
  };
}

export function calendarLabel(scale: CalendarScale, period: Period, current: number) {
  const { from, to } = period;
  if (from === current) return `This ${scaleName(scale)}`;
  if (to === current) return `Last ${scaleName(scale)}`;
  switch (scale) {
    case "year": return yearLabel.format(local(from));
    case "month": return monthLabel.format(local(from));
    case "week": return dateLabel.formatRange(local(from), local(to - 1));
    case "day": return localDateLabel(from);
    case "hour": return `${localDateLabel(from)}, ${localTimeLabel(from)}`;
  }
}

export function columnLabel(scale: CalendarScale, time: number, index: number, length: number) {
  const date = local(time);
  switch (scale) {
    case "year": return shortMonth.format(date);
    case "month": return index === 0 || index === length - 1 || (date.getDate() % 5 === 0 && index < length - 3)
      ? dayNumber.format(date) : "";
    case "week": return weekday.format(date);
    case "day": return index % 4 === 0 && index < length - 1 ? hourNumber.format(date) : "";
    case "hour": return index % 3 === 0 || index === length - 1 ? `:${minuteNumber.format(date.getMinutes())}` : "";
  }
}
