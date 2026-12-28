import type { Finding } from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly problems: { field: string; message: string }[] = [],
    readonly findings: Finding[] = [],
  ) {
    super(message);
  }
  /** The message for one form field. */
  at(field: string): string | undefined {
    return this.problems.find((problem) => problem.field === field)?.message;
  }
}

async function call<T>(
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const isText = typeof body === 'string';
  // The two kinds of files that the app takes in: official XML, and CSV lists.
  const textType = isText && body.trimStart().startsWith('<') ? 'application/xml' : 'text/csv';
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': isText ? textType : 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : isText ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'The server does not answer. Check your connection, then try again.');
  }
  const data = (await response.json().catch(() => null)) as any;
  if (response.ok) return data as T;
  throw new ApiError(
    response.status,
    data?.message ?? 'Something went wrong. Try again.',
    data?.problems,
    data?.findings,
  );
}

export const api = {
  get: <T>(path: string) => call<T>('GET', `/api${path}`),
  post: <T>(path: string, body: unknown = {}, headers?: Record<string, string>) =>
    call<T>('POST', `/api${path}`, body, headers),
  put: <T>(path: string, body: unknown) => call<T>('PUT', `/api${path}`, body),
  patch: <T>(path: string, body: unknown) => call<T>('PATCH', `/api${path}`, body),
  delete: <T>(path: string) => call<T>('DELETE', `/api${path}`),
};
/** The fake provider has its own address. Only the test page uses it. */
export const fake = {
  get: <T>() => call<T>('GET', '/fake/control'),
  put: <T>(body: unknown) => call<T>('PUT', '/fake/control', body),
  spoil: <T>(body: unknown) => call<T>('POST', '/fake/control/mistake', body),
  supplierInvoice: (body: unknown) =>
    call<{ number: string; xml?: string }>('POST', '/fake/control/supplier-invoice', body),
  clear: <T>() => call<T>('DELETE', '/fake/control/received'),
};
