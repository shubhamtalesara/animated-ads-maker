import { NextResponse } from "next/server";

/** Wrap a route handler: JSON errors instead of opaque 500s. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const status = e instanceof HttpError ? e.status : 500;
      if (status >= 500) console.error(e);
      return NextResponse.json({ error: message }, { status });
    }
  };
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const json = (data: unknown, init?: ResponseInit) => NextResponse.json(data, init);
