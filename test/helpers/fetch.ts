import type { TestContext } from 'node:test';

export function mockFetch(t: TestContext, respond: (url: string, init: RequestInit) => Promise<Response>) {
    return t.mock.method(globalThis, 'fetch', (input: string | URL | Request, init: RequestInit = {}) =>
        respond(input instanceof Request ? input.url : String(input), init));
}
