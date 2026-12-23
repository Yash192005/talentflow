import { plusDays } from '@talentflow/shared';
export { plusDays, possibleInstants, startOfDate, wallMinute } from '@talentflow/shared';
export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function monday(date: string) {
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
  return plusDays(date, -((weekday + 6) % 7));
}

export function localLabel(instant: string, zone: string, full = true) {
  return new Intl.DateTimeFormat(
    undefined,
    full
      ? {
          timeZone: zone,
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          timeZoneName: 'short',
        }
      : { timeZone: zone, hour: 'numeric', minute: '2-digit' },
  ).format(new Date(instant));
}
export function dayLabel(date: string, long = false) {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: 'UTC',
    weekday: long ? 'long' : 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(date + 'T00:00:00Z'));
}
export function offsetLabel(instant: string, zone: string) {
  return (
    new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(new Date(instant))
      .find((part) => part.type === 'timeZoneName')?.value ?? zone
  );
}
export const zones = ['UTC', ...Intl.supportedValuesOf('timeZone')];
