export type Priority = 'MUST' | 'NORMAL' | 'OPTIONAL';
export type EditionStatus = 'PENDING' | 'CONFIRMED' | 'EXCLUDED';
export interface EventLocation { address: string; day: number; updatedAt?: string }
export interface Edit<T> { updatedAt: string; value: T }
export interface EventEdit {
  edition?: Edit<EditionStatus | null>;
  locations?: Edit<EventLocation[] | null>;
  priorities?: Record<string, Edit<Priority | null>>;
}
export type EventEdits = Record<string, EventEdit>;

/** User edits have their own clocks; refreshing a profile must not replace them. */
export function mergeEventEdits(a: EventEdits = {}, b: EventEdits = {}): EventEdits {
  const newer = <T>(x?: Edit<T>, y?: Edit<T>) => !x ? y : !y ? x : Date.parse(y.updatedAt) > Date.parse(x.updatedAt) ? y : x;
  return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(event => {
    const x = a[event], y = b[event];
    const locations = newer(x?.locations, y?.locations);
    const edition = newer(x?.edition, y?.edition);
    const priorities = Object.fromEntries([...new Set([...Object.keys(x?.priorities ?? {}), ...Object.keys(y?.priorities ?? {})])]
      .map(day => [day, newer(x?.priorities?.[day], y?.priorities?.[day])!]));
    return [event, { ...(edition ? { edition } : {}), ...(locations ? { locations } : {}), ...(Object.keys(priorities).length ? { priorities } : {}) }];
  }));
}
