const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

/** Seconds since 1970 or an ISO time. Always UTC, so the server and every visitor print the same. */
type Time = number | string;
const iso = (t: Time) => new Date(typeof t === 'number' ? t * 1000 : t).toISOString();
const day = (t: Time) => `${Number(iso(t).slice(8, 10))} ${MONTHS[Number(iso(t).slice(5, 7)) - 1]}`;

export const date = (t: Time) => `${day(t)} ${iso(t).slice(0, 4)}`;
export const clock = (t: Time) => `${iso(t).slice(11, 19)} UTC`;
export const time = (t: Time) => `${date(t)}, ${clock(t)}`;
export const minute = (t: Time) => `${day(t)}, ${iso(t).slice(11, 16)} UTC`;

export const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-6)}`;
