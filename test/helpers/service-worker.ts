import assert from 'node:assert/strict';
import vm from 'node:vm';

/** Install the generated worker and wait for activation before simulating requests. */
export async function startWorker(script: string, base: string, caches: object,
    fetch: () => Promise<Response> = async () => { throw new Error('offline'); }) {
    const handlers = new Map<string, (event: object) => void>();
    vm.runInNewContext(script, {
        URL, Response, fetch, caches,
        self: {
            location: new URL('service-worker.js', base), clients: { claim() {} }, skipWaiting() {},
            addEventListener: (name: string, handler: (event: object) => void) => handlers.set(name, handler)
        }
    });
    for (const event of ['install', 'activate']) {
        const handler = handlers.get(event);
        assert.ok(handler, event);
        await new Promise(resolve => handler({ waitUntil: resolve }));
    }
    const handler = handlers.get('fetch');
    assert.ok(handler, 'fetch');
    return (file: string, destination: string, mode = 'same-origin') => new Promise<unknown>(resolve => handler({
        request: { url: new URL(file, base).href, method: 'GET', destination, mode }, respondWith: resolve
    }));
}
