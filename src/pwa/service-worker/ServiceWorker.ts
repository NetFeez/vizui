/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Service Worker runtime: routing, strategies, cache, messaging
 * and notifications. It owns only worker-context responsibilities.
 * @license Apache-2.0
 */

import EventsBase from '../../events/Events.js';

import Protocol from '../protocol/Protocol.js';
import Channel from '../shared/Channel.js';
import EventApi from '../shared/EventApi.js';
import PwaError from '../shared/PwaError.js';
import RequestApi from '../shared/RequestApi.js';

import PwaCache from './PwaCache.js';
import Strategy from './Strategy.js';

/** Runtime instance to create inside a Service Worker script. **/
export class ServiceWorker<
    Requests extends object = Channel.Contracts,
    Events extends object = Channel.EventContracts
> extends EventsBase<ServiceWorker.EventMap> {
    /** Versioned cache facade owned by this worker. **/
    public readonly cache: PwaCache;

    /** Two-way requests handled or sent by this worker. **/
    public readonly request: RequestApi<Requests, Events>;

    /** One-way events, including native lifecycle events. **/
    public readonly event: EventApi<Events, Requests & Protocol.BuiltinRequests>;

    /** Notification display API. **/
    public readonly notifications: ServiceWorker.Notifications;

    /** Whether native listeners were already installed. **/
    public get started(): boolean { return this.vStarted; }

    /** The worker scope path used to resolve relative URLs. **/
    public get scope(): string { return this.vScopePath; }

    /** The channel shared by the request and event surfaces. **/
    private readonly vChannel: Channel<Requests & Protocol.BuiltinRequests, Events>;

    /** The worker environment. **/
    private readonly vHost: ServiceWorker.WorkerScope;

    /** Fetch implementation used by strategies. **/
    private readonly vFetch: typeof globalThis.fetch;

    /** Normalized cache configuration. **/
    private readonly vCacheOptions: Required<ServiceWorker.CacheOptions>;

    /** URLs to cache during install. **/
    private readonly vPrecache: readonly string[];

    /** Fallback document for navigations, resolved against the scope. **/
    private readonly vNavigationFallback: string | null;

    /** Compiled fetch routes, in registration order. **/
    private readonly vRoutes: ServiceWorker.Route[] = [];

    /** Global predicates that bypass routing. **/
    private readonly vIgnore: Array<ServiceWorker.IgnoreRule> = [];

    /** Whether a new worker may activate without an explicit request. **/
    private vSkipWaiting = false;

    /** Scope pathname with a trailing slash. **/
    private readonly vScopePath: string;

    /** Whether native listeners were installed. **/
    private vStarted = false;

    /** Native listeners installed by `start()` and `event.on()`. **/
    private readonly vOff: Array<() => void> = [];

    /**
     * Creates the worker runtime. No global listener is installed until `start()`.
     * @param options - Cache, precache, fallback and environment options.
     */
    public constructor(options: ServiceWorker.Options = {}) {
        super();
        this.vHost = options.host ?? ServiceWorker.browserScope();
        this.vFetch = options.fetch ?? globalThis.fetch;
        this.vCacheOptions = {
            name: options.cache?.name ?? 'vizui',
            version: options.cache?.version ?? '1.0.0',
        };
        this.vPrecache = options.precache ?? [];
        this.vScopePath = ServiceWorker.scopePath(this.vHost.registration.scope);
        this.vNavigationFallback = options.navigationFallback
            ? this.resolve(options.navigationFallback)
            : null;

        const storage = this.vHost.caches ?? globalThis.caches;
        const opened = storage.open(this.cacheKey);
        // Keep a rejected open promise handled until a strategy awaits it.
        void opened.catch(() => undefined);
        this.cache = new PwaCache(
            this.vCacheOptions.name,
            this.vCacheOptions.version,
            opened,
            storage
        );
        this.vChannel = new Channel<Requests & Protocol.BuiltinRequests, Events>(
            new ServiceWorker.ServiceWorkerTransport(this.vHost),
            { timeout: options.requestTimeout ?? 5000, onError: (error) => this.reportError(error) }
        );
        this.request = new RequestApi<Requests, Events>(this.vChannel);
        this.event = new EventApi<Events, Requests & Protocol.BuiltinRequests>(
            this.vChannel,
            (name, listener) => this.listenNative(name, listener)
        );
        this.notifications = new ServiceWorker.Notifications(this.vHost);

        this.vChannel.handle('pwa:configure', async ({ data }) => {
            this.vSkipWaiting = Boolean(data.skipWaiting);
            if (this.vSkipWaiting) await this.vHost.skipWaiting();
            return { configured: true };
        });
        this.vChannel.handle('pwa:skip-waiting', async () => {
            await this.vHost.skipWaiting();
            return { skipped: true };
        });
    }

    /** Full CacheStorage key of the current version. **/
    public get cacheKey(): string {
        return `${this.vCacheOptions.name}@${this.vCacheOptions.version}`;
    }

    /**
     * Registers a fetch route. The first matching route wins.
     * @param pattern - Path pattern, regular expression or predicate.
     * @param strategy - A function following `Strategy.Handler`.
     * @param options - Per-route options passed into the strategy context.
     * @returns This worker, for chaining.
     */
    public router(
        pattern: ServiceWorker.Pattern,
        strategy: Strategy.Handler,
        options: ServiceWorker.RouteOptions = {}
    ): this {
        this.vRoutes.push({ match: this.compile(pattern), strategy, options });
        return this;
    }

    /**
     * Adds predicates whose requests bypass all routes and use the network.
     * @param rules - The predicates to add.
     * @returns This worker, for chaining.
     */
    public ignore(...rules: ServiceWorker.IgnoreRule[]): this {
        this.vIgnore.push(...rules);
        return this;
    }

    /**
     * Installs the native lifecycle listeners. Calling it twice is a no-op.
     * @returns This worker, for chaining.
     */
    public start(): this {
        if (this.vStarted) return this;
        this.vStarted = true;

        this.listenNative('install', (event) => {
            (event as EventApi.NativeEvent).waitUntil((async () => {
                if (this.vPrecache.length > 0) await this.cache.addAll(this.vPrecache.map((url) => this.resolve(url)));
                await this.cache.cleanup();
                this.emit('install', event as EventApi.NativeEvent);
            })());
        });
        this.listenNative('activate', (event) => {
            (event as EventApi.NativeEvent).waitUntil((async () => {
                await this.cache.cleanup();
                await this.vHost.clients.claim();
                this.emit('activate', event as EventApi.NativeEvent);
            })());
        });
        this.listenNative('fetch', (event) => {
            const fetchEvent = event as EventApi.NativeFetchEvent;
            fetchEvent.respondWith(this.handleFetch(fetchEvent));
            this.emit('fetch', fetchEvent);
        });
        this.listenNative('message', (event) => { this.emit('message', event as EventApi.NativeMessageEvent); });
        return this;
    }

    /** Removes every listener installed by this runtime. This is terminal. **/
    public stop(): void {
        for (const off of this.vOff) off();
        this.vOff.length = 0;
        this.vChannel.close();
        this.vStarted = false;
    }

    /**
     * Resolves a scope-relative URL.
     * @param path - The path or absolute URL.
     * @returns The resolved URL.
     */
    protected resolve(path: string): string {
        if (/^https?:\/\//i.test(path)) return path;
        const url = path.startsWith('/') ? path : `${this.vScopePath}${path}`;
        if (this.vScopePath === '/' || url.startsWith(this.vScopePath)) return url;
        return `${this.vScopePath.replace(/\/$/, '')}${url}`;
    }

    /**
     * Compiles a route pattern into a predicate.
     * @param pattern - The pattern to compile.
     * @returns The resulting matcher.
     */
    protected compile(pattern: ServiceWorker.Pattern): ServiceWorker.Matcher {
        if (typeof pattern === 'function') return pattern;
        if (pattern instanceof RegExp) {
            const regex = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
            return ({ url }) => regex.test(url.pathname) || regex.test(url.href);
        }

        const path = this.resolve(pattern);
        const source = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*');
        const regex = new RegExp(`^${source}$`);
        return ({ url }) => regex.test(url.pathname);
    }

    /**
     * Produces a response for a fetch event.
     * @param event - The native fetch event.
     * @returns The response to hand to `respondWith`.
     */
    protected async handleFetch(event: EventApi.NativeFetchEvent): Promise<Response> {
        const request = event.request;
        const url = new URL(request.url);
        const context: ServiceWorker.RouteContext = { request, url, event };

        if (this.vIgnore.some((rule) => rule(context))) return this.vFetch(request);
        const route = this.vRoutes.find((entry) => {
            const methods = entry.options.methods ?? ['GET'];
            return methods.includes(request.method) && entry.match(context);
        });
        if (!route) {
            if (request.mode === 'navigate' && this.vNavigationFallback) {
                const cached = await this.cache.match(this.vNavigationFallback);
                if (cached) return cached;
            }
            return this.vFetch(request);
        }

        try {
            const strategyContext: Strategy.Context = {
                cache: await this.cache.native,
                fetch: (input, init) => this.vFetch(input, init),
                ...route.options,
                waitUntil: (promise) => event.waitUntil(promise),
                onError: (error) => this.reportError(error),
            };
            try {
                return await route.strategy(request, strategyContext);
            } catch (error) {
                this.reportError(error);
                if (strategyContext.offline) return strategyContext.offline;
                return new Response('Service Worker error', { status: 503, statusText: 'Service Unavailable' });
            }
        } catch (error) {
            this.reportError(error);
            if (route.options.offline) return route.options.offline;
            return this.vFetch(request);
        }
    }

    /**
     * Registers a native listener and remembers how to remove it.
     * @param name - The native event name.
     * @param listener - The listener to register.
     * @returns The unsubscribe function.
     */
    private listenNative(name: string, listener: (event: never) => void): () => void {
        const handler = listener as (event: Event) => void;
        this.vHost.addEventListener(name, handler);
        const off = (): void => this.vHost.removeEventListener(name, handler);
        this.vOff.push(off);
        return off;
    }

    /**
     * Reports a strategy or protocol failure through the `error` event.
     * @param error - The caught value.
     */
    private reportError(error: unknown): void {
        const wrapped = error instanceof PwaError
            ? error
            : new PwaError(PwaError.Code.CACHE, 'Service Worker strategy failed.', error);
        this.emit('error', wrapped);
    }

    /**
     * Derives a scope path with a trailing slash.
     * @param scope - The registration scope.
     * @returns The normalized pathname.
     */
    private static scopePath(scope: string): string {
        let path: string;
        try { path = new URL(scope, 'https://vizui.local').pathname; }
        catch { path = '/'; }
        return path.endsWith('/') ? path : `${path}/`;
    }

    /**
     * Creates a host backed by the current browser worker scope.
     * @returns The worker scope.
     */
    private static browserScope(): ServiceWorker.WorkerScope {
        // The project compiles with DOM types; inside a worker `self` is the
        // ServiceWorkerGlobalScope exposed by the browser at runtime.
        return self as unknown as ServiceWorker.WorkerScope;
    }
}

export namespace ServiceWorker {
    /** Worker runtime options. **/
    export interface Options {
        /** Cache name and version. **/
        cache?: CacheOptions;
        /** URLs cached on install, resolved against the worker scope. **/
        precache?: string[];
        /** Cached document served for unmatched navigations. **/
        navigationFallback?: string;
        /** Default request timeout in milliseconds. **/
        requestTimeout?: number;
        /** Fetch implementation used by strategies, injectable in tests. **/
        fetch?: typeof globalThis.fetch;
        /** Injectable worker scope, useful in tests. **/
        host?: WorkerScope;
    }

    /** Versioned cache options. **/
    export interface CacheOptions {
        name?: string;
        version?: string;
    }

    /** Route matching source. **/
    export type Pattern = string | RegExp | Matcher;

    /** Route predicate. **/
    export type Matcher = (context: RouteContext) => boolean;

    /** Predicate that bypasses routing. **/
    export type IgnoreRule = Matcher;

    /** Per-route options passed into `Strategy.Context`. **/
    export interface RouteOptions {
        timeout?: number;
        maxEntries?: number;
        maxAge?: number;
        offline?: Response;
        methods?: string[];
    }

    /** Context given to matchers and ignore rules. **/
    export interface RouteContext {
        request: Request;
        url: URL;
        event: EventApi.NativeFetchEvent;
    }

    /** Compiled route. **/
    export interface Route {
        match: Matcher;
        strategy: Strategy.Handler;
        options: RouteOptions;
    }

    /** Minimal worker scope used by the runtime. **/
    export interface WorkerScope {
        /** CacheStorage instance used by the runtime. **/
        caches?: PwaCache.Storage;
        registration: {
            scope: string;
            showNotification(title: string, options?: NotificationOptions): Promise<void>;
        };
        addEventListener(type: string, listener: (event: never) => void): void;
        removeEventListener(type: string, listener: (event: never) => void): void;
        skipWaiting(): Promise<void>;
        clients: {
            claim(): Promise<void>;
            matchAll(options?: { type?: string; includeUncontrolled?: boolean }): Promise<Array<ServiceWorker.Client>>;
        };
    }

    /** Client that can receive worker messages. **/
    export interface Client {
        id: string;
        postMessage(message: unknown): void;
    }

    /** Notification display surface. **/
    export class Notifications {
        /**
         * Creates the notification surface.
         * @param host - The worker scope.
         */
        public constructor(private readonly host: WorkerScope) {}

        /**
         * Shows a notification through the browser, not a custom UI system.
         * @param title - The notification title.
         * @param options - Standard notification options.
         * @returns A promise resolving when the browser accepted the notification.
         */
        public show(title: string, options?: NotificationOptions): Promise<void> {
            return this.host.registration.showNotification(title, options);
        }
    }

    /** Transport that broadcasts worker messages to clients. **/
    export class ServiceWorkerTransport implements Channel.Transport {
        /** The target worker scope. **/
        private readonly vHost: WorkerScope;

        /** Source client of each in-flight request. **/
        private readonly vSources = new Map<string, string>();

        /**
         * Creates the transport.
         * @param host - The worker scope.
         */
        public constructor(host: WorkerScope) {
            this.vHost = host;
        }

        /**
         * Posts a message to the right client or to all window clients.
         * @param message - The protocol message.
         */
        public async post(message: Protocol.Message): Promise<void> {
            const clients = await this.vHost.clients.matchAll({ type: 'window', includeUncontrolled: true });
            const target = this.target(message);
            const recipients = target
                ? clients.filter((client) => client.id === target)
                : clients;
            for (const client of recipients) client.postMessage(message);
        }

        /**
         * Listens for protocol messages coming from clients.
         * @param handler - The channel dispatcher.
         * @returns The unsubscribe function.
         */
        public listen(handler: (message: Protocol.Message) => void): () => void {
            const listener = (event: { data: unknown; source?: { id?: string } | null }): void => {
                if (!Protocol.isMessage(event.data)) return;
                if (event.data.kind === 'request' && event.source?.id) {
                    this.vSources.set(event.data.id, event.source.id);
                }
                handler(event.data);
            };
            this.vHost.addEventListener('message', listener as (event: never) => void);
            return () => this.vHost.removeEventListener('message', listener as (event: never) => void);
        }

        /**
         * Finds the client a message must reach.
         * @param message - The outgoing message.
         * @returns The client id, when known.
         */
        private target(message: Protocol.Message): string | null {
            if ((message.kind === 'event' || message.kind === 'request') && message.clientId) return message.clientId;
            if (message.kind === 'response') {
                const id = this.vSources.get(message.id) ?? null;
                this.vSources.delete(message.id);
                return id;
            }
            return null;
        }
    }

    /** Events emitted by the worker runtime. **/
    export type EventMap = {
        install: [event: EventApi.NativeEvent];
        activate: [event: EventApi.NativeEvent];
        fetch: [event: EventApi.NativeFetchEvent];
        message: [event: EventApi.NativeMessageEvent];
        error: [error: PwaError];
    };
}

export default ServiceWorker;
