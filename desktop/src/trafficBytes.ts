export type ByteCounts = { received: string | null; sent: string | null };

export function sumBytes(rows: ByteCounts[]): ByteCounts {
  const total = (direction: keyof ByteCounts) => {
    let value: bigint | null = null;
    for (const row of rows) {
      const bytes = row[direction];
      if (bytes !== null) value = (value ?? 0n) + BigInt(bytes);
    }
    return value?.toString() ?? null;
  };
  return { received: total("received"), sent: total("sent") };
}

export const whole = new Intl.NumberFormat(undefined, { useGrouping: true });
export const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function exactBytes(bytes: string | null) {
  return bytes === null ? "Unavailable" : `${whole.format(BigInt(bytes))}\u00a0B`;
}

export function readableBytes(bytes: string | null) {
  return formatBytes(bytes, 1024, ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"]);
}

export function usageBytes(bytes: string | null) {
  return formatBytes(bytes, 1000, ["B", "KB", "MB", "GB"]);
}

function formatBytes(bytes: string | null, base: number, units: string[]) {
  if (bytes === null) return "Unavailable";
  let amount = Number(bytes);
  let unit = 0;
  while (amount >= base && unit < units.length - 1) {
    amount /= base;
    unit++;
  }
  return unit === 0 ? exactBytes(bytes) : `${decimal.format(amount)}\u00a0${units[unit]}`;
}
