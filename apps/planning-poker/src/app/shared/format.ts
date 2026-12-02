const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** "2 Dec 2026, 14:05" in the viewer's locale (epoch milliseconds in). */
export const formatDateTime = (ms: number): string => dateTime.format(ms);

/** "1 member", "3 members". */
export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n} ${n === 1 ? one : many}`;
