// Vendored by HelloHowAreYouHaveANiceDay/standards (profile logging); do not edit -- re-run sync.
export type Cause = 'upstream_timeout' | 'upstream_error' | 'auth_expired' | 'quota' | 'bad_input' | 'bug';
export type Fields = { cause?: Cause; error?: unknown; [key: string]: unknown };
export interface Logger {
  info(event: string, message: string, fields?: Fields): void;
  warn(event: string, message: string, fields?: Fields): void;
  error(event: string, message: string, fields?: Fields): void;
  child(fields: Fields): Logger;
}
export interface LoggedHandler {
  fetch?(request: Request, env: any, ctx: any, log: Logger): Response | Promise<Response>;
  scheduled?(controller: any, env: any, ctx: any, log: Logger): void | Promise<void>;
  [key: string]: unknown;
}
export function redacts(key: string): boolean;
export function logger(opts: { service: string; request_id?: string }): Logger;
export function withLogging<H extends LoggedHandler>(service: string, handler: H): H;
export function withLogging(service: string, fetch: (request: Request, env: any, ctx: any, log: Logger) => Response | Promise<Response>): { fetch(request: Request, env: any, ctx: any): Promise<Response> };
export function upstream<T extends { status: number }>(log: Logger, host: string, fn: (signal: AbortSignal) => Promise<T>, timeoutMs?: number): Promise<T>;
