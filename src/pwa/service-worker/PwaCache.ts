/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Versioned CacheStorage facade with scoped cleanup.
 * @license Apache-2.0
 */

export class PwaCache {
    private readonly vName: string;
    private readonly vVersion: string;
    private readonly vCache: Cache | Promise<Cache>;
    private readonly vStorage: PwaCache.Storage;

    /**
     * Creates a facade over a native cache or its pending open operation.
     * @param name - Application cache name.
     * @param version - Cache version.
     * @param cache - The native cache instance or a promise for it.
     * @param storage - The CacheStorage used for cleanup, injectable in tests.
     */
    public constructor(name: string, version: string, cache: Cache | Promise<Cache>, storage: PwaCache.Storage = globalThis.caches) {
        this.vName = name;
        this.vVersion = version;
        this.vCache = cache;
        this.vStorage = storage;
    }

    public get name(): string { return this.vName; }
    public get version(): string { return this.vVersion; }
    public get key(): string { return `${this.vName}@${this.vVersion}`; }
    public get native(): Promise<Cache> { return Promise.resolve(this.vCache); }

    /**
     * Opens a versioned cache.
     * @param name - Application cache name.
     * @param version - Cache version.
     * @returns The opened facade.
     */
    public static async open(name: string, version: string = '1.0.0', storage: PwaCache.Storage = globalThis.caches): Promise<PwaCache> {
        if (!name) throw new Error('[PwaCache] A cache name is required.');
        const cache = await storage.open(`${name}@${version}`);
        return new PwaCache(name, version, cache, storage);
    }

    /**
     * Adds one resource to the cache.
     * @param request - The resource URL or request.
     */
    public async add(request: RequestInfo): Promise<void> {
        const cache = await this.native;
        await cache.add(request);
    }

    /**
     * Adds several resources to the cache.
     * @param requests - The resource URLs or requests.
     */
    public async addAll(requests: RequestInfo[]): Promise<void> {
        const cache = await this.native;
        await cache.addAll(requests);
    }

    /**
     * Matches a cached response.
     * @param request - The resource URL or request.
     * @returns The cached response, when present.
     */
    public async match(request: RequestInfo): Promise<Response | undefined> {
        const cache = await this.native;
        return cache.match(request);
    }

    /**
     * Removes a cached resource.
     * @param request - The resource URL or request.
     * @returns Whether an entry was removed.
     */
    public async delete(request: RequestInfo): Promise<boolean> {
        const cache = await this.native;
        return await cache.delete(request);
    }

    /**
     * Lists cached requests.
     * @returns The cache keys, in insertion order.
     */
    public async keys(): Promise<readonly Request[]> {
        const cache = await this.native;
        return cache.keys();
    }

    /**
     * Stores a response under a request.
     * @param request - The cache key.
     * @param response - The response to store.
     */
    public async put(request: RequestInfo, response: Response): Promise<void> {
        const cache = await this.native;
        await cache.put(request, response);
    }

    /**
     * Deletes older versions of this application cache only.
     * @returns The names that were removed.
     */
    public async cleanup(): Promise<string[]> {
        const prefix = `${this.vName}@`;
        const names = (await this.vStorage.keys()).filter((name) => name.startsWith(prefix) && name !== this.key);
        await Promise.all(names.map((name) => this.vStorage.delete(name)));
        return names;
    }
}

export namespace PwaCache {
    /** Minimal CacheStorage surface required by the facade. **/
    export interface Storage {
        /** Opens or creates a cache. **/
        open(name: string): Promise<Cache>;
        /** Lists existing cache names. **/
        keys(): Promise<string[]>;
        /** Deletes a cache by name. **/
        delete(name: string): Promise<boolean>;
    }
}

export default PwaCache;
