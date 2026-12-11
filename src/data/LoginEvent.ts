/**
 * Login event model.
 *
 * A "login event" is a *simulated* record of the visitor opening this web page.
 * It is generated from the browser's local clock — never from GitHub, never from
 * a backend, and never hard-coded.
 */

export interface LoginEvent {
  /** Stable unique id, used for de-duplication and React-free list keys. */
  id: string;
  /** Local wall-clock time formatted as HH:mm:ss. */
  timestamp: string;
  /** Fixed message body: "Github login: A". */
  message: string;
  /** ISO-8601 timestamp of the underlying date, useful when sorting. */
  iso: string;
}

/** Device/user identity used to build the fixed message. */
export const LOGIN_IDENTITY = {
  device: 'Github',
  user: 'A',
} as const;

/** The fixed message suffix. `Github login: A`. */
export const LOGIN_MESSAGE = `${LOGIN_IDENTITY.device} login: ${LOGIN_IDENTITY.user}`;

/** Format a Date as local HH:mm:ss. */
export function formatClockTime(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Create a LoginEvent for the supplied moment. */
export function createLoginEvent(date: Date, id: string): LoginEvent {
  return {
    id,
    timestamp: formatClockTime(date),
    message: LOGIN_MESSAGE,
    iso: date.toISOString(),
  };
}

/** Render an event the way the terminal displays it: `[HH:mm:ss] Github login: A`. */
export function formatLoginEvent(event: LoginEvent): string {
  return `[${event.timestamp}] ${event.message}`;
}
