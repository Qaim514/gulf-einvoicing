import { AsyncLocalStorage } from 'node:async_hooks';

interface RequestContext {
  /** Set when a program made this request with an API key. The history shows it. */
  apiKeyId: string | null;
}
/** What belongs to the current request but is not worth passing through every function. */
export const requestContext = new AsyncLocalStorage<RequestContext>();
