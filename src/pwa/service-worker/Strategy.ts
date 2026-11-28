/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Interchangeable cache strategies as plain functions.
 * @license Apache-2.0
 */

import PwaError from '../shared/PwaError.js';

/** Shared execution context passed to every strategy. **/
export namespace Strategy {
    /** Everything a strategy needs from the worker and its configuration. **/
    export interface Context {
        /** The native cache selected for this route. **/
        cache: Cache;
        /** The fetch function, injectable in tests. **/
        fetch: typeof globalThis.fetch;
        /** Network timeout in milliseconds. **/
        timeout?: number;
        /** Maximum number of cached entries. **/
        maxEntries?: number;
        /** Maximum cached age in seconds. Only applies to responses stored by VizUI. **/
        maxAge?: number;
        /** Response returned when the network and the cache both fail. **/
        offline?: Response;
        /** Keeps background revalidation alive after the fetch event ends. **/
        waitUntil?: (promise: Promise<unknown>) => void;
        /** Receives non-fatal strategy failures. **/
        onError?: (error: unknown) => void;
    }

    /** Contract implemented by built-in and custom strategies alike. **/
    export type Handler = (request: Request, context: Context) => Promise<Response>;

    /** Cache first: serve the cache, otherwise fetch and store the response. **/
    export async function cacheFirst(request: Request, context: Context): Promise<Response> {
        const cached = await read(request, context);
        if (cached) return cached;
        try {
            const response = await timed(context.fetch(request), context.timeout);
            if (isCacheable(response)) await store(request, response, context);
            return response;
        } catch (error) { return fallback(request, context, error); }
    }

    /** Network first: prefer fresh data, fall back to the cache and offline response. **/
    export async function networkFirst(request: Request, context: Context): Promise<Response> {
        try {
            const response = await timed(context.fetch(request), context.timeout);
            if (isCacheable(response)) await store(request, response, context);
            return response;
        } catch (error) {
            const cached = await read(request, context);
            if (cached) return cached;
            return fallback(request, context, error);
        }
    }

    /** Serve the cached response and revalidate in the background. **/
    export async function staleWhileRevalidate(request: Request, context: Context): Promise<Response> {
        const cached = await read(request, context);
        const revalidate = async (): Promise<void> => {
            try {
                const response = await timed(context.fetch(request), context.timeout);
                if (isCacheable(response)) await store(request, response, context);
            } catch (error) { context.onError?.(error); }
        };

        if (cached) {
            const pending = revalidate();
            if (context.waitUntil) context.waitUntil(pending);
            return cached;
        }

        try {
            const response = await timed(context.fetch(request), context.timeout);
            if (isCacheable(response)) await store(request, response, context);
            return response;
        } catch (error) { return fallback(request, context, error); }
    }

    /** Never use the cache and never store a response. **/
    export async function networkOnly(request: Request, context: Context): Promise<Response> {
        try { return await timed(context.fetch(request), context.timeout); }
        catch (error) { return fallback(request, context, error); }
    }

    /** Only answer from the cache. No network is attempted. **/
    export async function cacheOnly(request: Request, context: Context): Promise<Response> {
        const cached = await read(request, context);
        if (cached) return cached;
        return fallback(request, context);
    }

    /**
     * Decides whether a response may enter the cache.
     * @param response - The response to inspect.
     * @returns Whether the response is cacheable.
     */
    export function isCacheable(response: Response): boolean {
        if (response.type === 'opaque') return true;
        if (!response.ok) return false;
        const control = response.headers.get('cache-control')?.toLowerCase() ?? '';
        if (/\bno-store\b/.test(control)) return false;
        if (response.headers.get('vary')?.trim().toLowerCase() === '*') return false;
        // Responses created in tests or by caches.match may have no URL; the
        // remaining checks are enough to decide whether they can be cached.
        if (!response.url) return true;
        try { return /^https?:$/.test(new URL(response.url).protocol); }
        catch { return false; }
    }

    /**
     * Last-resort answer shared by every strategy.
     * @param request - The unfulfilled request.
     * @param context - The execution context.
     * @param error - The failure that triggered the fallback, when any.
     * @returns The configured offline response.
     * @throws `PwaError` when no offline response exists.
     */
    export async function fallback(request: Request, context: Context, error?: unknown): Promise<Response> {
        if (error !== undefined) context.onError?.(error);
        if (context.offline) return context.offline;
        throw new PwaError(PwaError.Code.CACHE, `No cached or offline response for "${request.url}".`, error);
    }

    /**
     * Reads a cached entry, discarding entries older than `maxAge`.
     * @param request - The request to match.
     * @param context - The execution context.
     * @returns The cached response, when still usable.
     */
    async function read(request: Request, context: Context): Promise<Response | undefined> {
        const cached = await context.cache.match(request);
        if (!cached) return undefined;
        if (!context.maxAge || cached.type === 'opaque') return cached;

        const header = cached.headers.get('x-vizui-cached-at');
        if (header === null) return cached;
        const stamped = Number(header);
        if (!Number.isFinite(stamped)) return cached;
        if (Date.now() - stamped > context.maxAge * 1000) {
            await context.cache.delete(request);
            return undefined;
        }
        return cached;
    }

    /**
     * Stores a cacheable response and enforces the entry limit.
     * @param request - The cache key.
     * @param response - The response to store.
     * @param context - The execution context.
     */
    async function store(request: Request, response: Response, context: Context): Promise<void> {
        let stored = response.clone();
        if (context.maxAge && response.type !== 'opaque') {
            const headers = new Headers(response.headers);
            headers.set('x-vizui-cached-at', String(Date.now()));
            const clone = response.clone();
            stored = new Response(clone.body, {
                status: response.status,
                statusText: response.statusText,
                headers,
            });
        }
        await context.cache.put(request, stored);
        if (!context.maxEntries) return;

        const keys = await context.cache.keys();
        if (keys.length <= context.maxEntries) return;
        for (const key of keys.slice(0, keys.length - context.maxEntries)) {
            await context.cache.delete(key);
        }
    }

    /**
     * Adds a timeout without abandoning or double-reporting the original promise.
     * @param promise - The network promise.
     * @param timeout - The timeout in milliseconds.
     * @returns The resolved response.
     */
    function timed(promise: Promise<Response>, timeout?: number): Promise<Response> {
        if (!timeout) return promise;
        return new Promise<Response>((resolve, reject) => {
            const timer = setTimeout(() => {
                reject(new PwaError(PwaError.Code.TIMEOUT, `Network request timed out after ${timeout} ms.`));
            }, timeout);
            promise.then(
                (value) => { clearTimeout(timer); resolve(value); },
                (error: unknown) => { clearTimeout(timer); reject(error); }
            );
        });
    }
}

export default Strategy;
