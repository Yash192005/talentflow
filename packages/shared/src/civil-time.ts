const minute = 60_000;
const day = 86_400_000;
const parts = new Map<string, Intl.DateTimeFormat>();

export function wallMinute(instant: string | number, zone: string) {
  let formatter = parts.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    parts.set(zone, formatter);
  }
  const fields = Object.fromEntries(
    formatter.formatToParts(new Date(instant)).map((field) => [field.type, field.value]),
  );
  return (
    fields.year + '-' + fields.month + '-' + fields.day + 'T' + fields.hour + ':' + fields.minute
  );
}

export function possibleInstants(wall: string, zone: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(wall)) return [];
  const nominal = Date.parse(wall + ':00Z');
  if (!Number.isFinite(nominal)) return [];
  const matches = new Set<number>();
  for (let hour = -36; hour <= 36; hour += 6) {
    const sample = nominal + hour * 60 * minute;
    const offset = Date.parse(wallMinute(sample, zone) + ':00Z') - sample;
    const candidate = nominal - offset;
    if (wallMinute(candidate, zone) === wall) matches.add(candidate);
  }
  return [...matches].sort((a, b) => a - b).map((value) => new Date(value).toISOString());
}

export function plusDays(date: string, count: number) {
  return new Date(Date.parse(date + 'T00:00:00Z') + count * day).toISOString().slice(0, 10);
}

export function startOfDate(date: string, zone: string) {
  const start = Date.parse(date + 'T00:00:00Z');
  for (let delta = 0; delta <= 1440; delta += 15) {
    const wall = new Date(start + delta * minute).toISOString().slice(0, 16);
    const instant = possibleInstants(wall, zone)[0];
    if (instant) return instant;
  }
  return new Date(start).toISOString();
}
