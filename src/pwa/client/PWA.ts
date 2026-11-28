/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Application-side PWA integration: capabilities, registration,
 * updates, communication, push and connectivity. Never registers on import.
 * @license Apache-2.0
 */

import Config from '../../core/Config.js';
import EventsBase from '../../events/Events.js';

import Protocol from '../protocol/Protocol.js';
import Channel from '../shared/Channel.js';
import EventApi from '../shared/EventApi.js';
import Manifest from '../shared/Manifest.js';
import PwaError from '../shared/PwaError.js';
import RequestApi from '../shared/RequestApi.js';
import PwaConnectivity from './PwaConnectivity.js';
import PwaPush from './PwaPush.js';
import PwaUpdate from './PwaUpdate.js';
import { WorkerTransport, type PwaWorkerLike } from './WorkerTransport.js';

/** Application side of the PWA integration. **/
export class PWA<
    Requests extends object = Channel.Contracts,
    Events extends object = Channel.EventContracts
> extends EventsBase<PWA.EventMap> {
    /** The normalized web app manifest, when configured. **/
    public readonly manifest: PWA.Manifest | null;

    /** The normalized worker registration options, when configured. **/
    public readonly worker: PWA.ResolvedWorkerOptions | null;

    /** Two-way requests sent to the worker. **/
    public readonly request: RequestApi<Requests, Events>;

    /** One-way events sent to and received from the worker. **/
    public readonly event: EventApi<Events, Requests & Protocol.BuiltinRequests>;

    /** Explicit update lifecycle. **/
    public readonly update: PwaUpdate<Requests, Events>;

    /** Push subscription management. **/
    public readonly push: PwaPush<Requests, Events>;

    /** Current connectivity state. **/
    public readonly connectivity: PwaConnectivity<Requests, Events>;

    /** Whether PWA integration was enabled in the application options. **/
    public get enabled(): boolean { return this.vEnabled; }

    /** The normalized base path used to resolve PWA URLs. **/
    public get base(): string { return this.vBase; }

    /** The active registration, once `start()` or `register()` succeeded. **/
    public get registration(): ServiceWorkerRegistration | null { return this.vRegistration; }

    /** The current lifecycle status. **/
    public get status(): PWA.Status { return this.vStatus; }

    /** Detected browser capabilities. **/
    public get features(): PWA.Features { return PWA.detectFeatures(this.vHost); }

    /** Whether this environment can run the PWA integration. **/
    public get capable(): boolean { return this.vEnabled && this.features.serviceWorker; }

    /** The injected host, exposed so collaborators can use the same APIs. **/
    public get host(): PWA.Host { return this.vHost; }

    /** The shared message channel. **/
    private readonly vChannel: Channel<Requests & Protocol.BuiltinRequests, Events>;

    /** The environment abstraction, replaceable in tests. **/
    private readonly vHost: PWA.Host;

    /** Whether PWA was enabled by configuration. **/
    private readonly vEnabled: boolean;

    /** Normalized deployment base. **/
    private readonly vBase: string;

    /** Effective request timeout. **/
    private readonly vTimeout: number;

    /** Whether explicit startup already ran. **/
    private vStarted = false;

    /** Shared registration promise, preventing duplicate registrations. **/
    private vRegistering: Promise<ServiceWorkerRegistration> | null = null;

    /** Successful registration, when available. **/
    private vRegistration: ServiceWorkerRegistration | null = null;

    /** Current lifecycle status. **/
    private vStatus: PWA.Status;

    /** Host and registration listeners installed by `start()`. **/
    private readonly vOff: Array<() => void> = [];

    /**
     * Creates the integration without registering anything.
     * @param config - Manifest, worker, update and communication options.
     * @param host - The browser host, injectable for tests.
     */
    public constructor(config: PWA.Config = {}, host: PWA.Host = PWA.browserHost()) {
        super();
        this.vHost = host;
        this.vEnabled = config.enabled !== false;
        this.vBase = Config.normalizeBase(config.base);
        this.vTimeout = config.timeout ?? 5000;
        this.vStatus = this.vEnabled ? 'idle' : 'disabled';

        this.manifest = config.manifest ? PWA.manifest({ ...config.manifest, base: this.vBase }) : null;
        this.worker = config.worker ? PWA.worker({ ...config.worker, base: this.vBase }) : null;

        const transport: Channel.Transport = this.vEnabled
            ? new PWA.PageTransport(this.vHost)
            : new PWA.DisabledTransport();
        this.vChannel = new Channel<Requests & Protocol.BuiltinRequests, Events>(
            transport,
            { timeout: this.vTimeout, onError: (error) => this.reportError(PwaError.Code.PROTOCOL, 'PWA channel failure.', error) }
        );
        this.request = new RequestApi<Requests, Events>(this.vChannel);
        this.event = new EventApi<Events, Requests & Protocol.BuiltinRequests>(this.vChannel);
        this.update = new PwaUpdate(this, PWA.update(config.update));
        this.push = new PwaPush(this);
        this.connectivity = new PwaConnectivity(this);
    }

    /**
     * Starts the PWA integration explicitly. Failures are reported through the
     * `error` event instead of being thrown, so the application keeps running.
     * @returns A promise resolving once startup was attempted.
     */
    public async start(): Promise<void> {
        if (!this.vEnabled || this.vStarted) return;
        this.vStarted = true;

        this.attachHost();
        if (!this.capable) { this.vStarted = false; this.setStatus('unsupported'); return; }
        if (!this.worker) { this.vStarted = false; this.setStatus('idle'); return; }

        try {
            const registration = await this.register();
            if (!registration) { this.vStarted = false; return; }
            this.vRegistration = registration;
            this.watch(registration);
            await this.configure(registration);
            this.setStatus(PWA.statusOf(registration));
            this.emit('ready', registration);
        } catch (error) {
            this.vStarted = false;
            this.setStatus('error');
            this.reportError(PwaError.Code.REGISTRATION, 'Unable to register the service worker.', error);
        }
    }

    /**
     * Registers the worker strictly. This is the only method that throws on a
     * real registration failure.
     * @returns The registration, or null when the environment has no Service Worker API.
     * @throws `PwaError` when registration fails or no worker was configured.
     */
    public async register(): Promise<ServiceWorkerRegistration | null> {
        if (!this.capable) throw new PwaError(PwaError.Code.CAPABILITY, 'Service Worker is not available in this environment.');
        if (!this.worker) throw new PwaError(PwaError.Code.REGISTRATION, 'No worker was configured.');

        if (!this.vRegistering) {
            const container = this.vHost.navigator.serviceWorker!;
            const promise = container.register(this.worker.url, {
                ...(this.worker.scope ? { scope: this.worker.scope } : {}),
                ...(this.worker.type ? { type: this.worker.type } : {}),
                ...(this.worker.updateViaCache ? { updateViaCache: this.worker.updateViaCache } : {}),
            });
            this.vRegistering = promise.catch((error: unknown) => {
                this.vRegistering = null;
                throw error;
            });
        }
        return this.vRegistering;
    }

    /**
     * Removes the worker registration. Host listeners are left intact until `stop()`.
     * @returns Whether the registration was removed.
     */
    public async unregister(): Promise<boolean> {
        if (!this.vEnabled || !this.vRegistration) return false;
        const removed = await this.vRegistration.unregister();
        if (removed) {
            this.vRegistration = null;
            this.vRegistering = null;
            this.vStarted = false;
            this.setStatus('idle');
        }
        return removed;
    }

    /**
     * Removes listeners installed by `start()`. Registration itself is kept.
     */
    public stop(): void {
        for (const off of this.vOff) off();
        this.vOff.length = 0;
        this.vStarted = false;
    }

    /**
     * Reports a failure through the `error` event with a stable category.
     * @param code - The failure category.
     * @param message - The context message.
     * @param cause - The original error.
     */
    public reportError(code: PwaError.Code, message: string, cause?: unknown): void {
        this.emit('error', new PwaError(code, message, cause));
    }

    /**
     * Sends a request directly to a worker object, used for waiting/installing
     * workers that do not control the page yet.
     * @param worker - The target worker.
     * @param name - The request name.
     * @param data - The request payload.
     * @param options - Per-request options.
     * @returns The response payload.
     */
    public async sendToWorker<K extends keyof (Requests & Protocol.BuiltinRequests)>(
        worker: PwaWorkerLike,
        name: K,
        data: Channel.RequestData<Requests & Protocol.BuiltinRequests, K>,
        options?: Channel.SendOptions
    ): Promise<Channel.ResponseData<Requests & Protocol.BuiltinRequests, K>> {
        if (!this.vEnabled) throw new PwaError(PwaError.Code.CAPABILITY, 'The PWA integration is disabled.');
        const channel = new Channel<Requests & Protocol.BuiltinRequests, Events>(
            new WorkerTransport(worker, this.vHost.navigator.serviceWorker),
            { timeout: options?.timeout ?? this.vTimeout }
        );
        try {
            return await channel.send(name, data, options);
        } finally {
            channel.close();
        }
    }

    /**
     * Normalizes manifest metadata and resolves relative URLs against `base`.
     * @param options - Raw manifest fields, optionally including `base`.
     * @returns A new normalized manifest.
     */
    public static manifest(options: PWA.ManifestOptions): PWA.Manifest {
        return Manifest.normalize(options);
    }

    /**
     * Normalizes worker registration options against `base`.
     * @param options - Raw worker options.
     * @returns A new normalized registration descriptor.
     */
    public static worker(options: PWA.WorkerOptions & { base?: string } = {}): PWA.ResolvedWorkerOptions {
        const base = Config.normalizeBase(options.base);
        return {
            url: PWA.resolve(base, options.url ?? 'sw.js', false),
            scope: PWA.resolve(base, options.scope ?? '/', true),
            type: options.type ?? 'module',
            ...(options.updateViaCache ? { updateViaCache: options.updateViaCache } : {}),
        };
    }

    /**
     * Normalizes update options and their defaults.
     * @param options - Raw update options.
     * @returns A new normalized update descriptor.
     */
    public static update(options: PWA.UpdateOptions = {}): PWA.UpdateOptions {
        return {
            skipWaiting: options.skipWaiting ?? false,
            timeout: options.timeout ?? 5000,
        };
    }

    /**
     * Detects capabilities without assuming any API exists.
     * @param host - The host to inspect.
     * @returns The detected feature set.
     */
    public static detectFeatures(host: PWA.Host): PWA.Features {
        const secure = typeof globalThis.isSecureContext === 'undefined' ? true : globalThis.isSecureContext;
        const serviceWorker = secure && Boolean(host.navigator.serviceWorker);
        const notifications = Boolean(host.Notification) && Boolean(host.navigator.serviceWorker);
        return {
            serviceWorker,
            notifications,
            push: serviceWorker && notifications && Boolean(host.PushManager),
        };
    }

    /**
     * Builds the browser host used by default.
     * @returns The current browser environment as a host.
     */
    public static browserHost(): PWA.Host {
        const nav: Partial<Navigator> = globalThis.navigator ?? {};
        const on = typeof globalThis.addEventListener === 'function'
            ? (type: string, listener: (event: Event) => void): void => globalThis.addEventListener(type, listener)
            : (): void => undefined;
        const off = typeof globalThis.removeEventListener === 'function'
            ? (type: string, listener: (event: Event) => void): void => globalThis.removeEventListener(type, listener)
            : (): void => undefined;
        return {
            navigator: { serviceWorker: nav.serviceWorker, onLine: nav.onLine },
            Notification: typeof globalThis.Notification === 'undefined' ? undefined : globalThis.Notification,
            PushManager: typeof globalThis.PushManager === 'undefined' ? undefined : globalThis.PushManager,
            addEventListener: on,
            removeEventListener: off,
            document: globalThis.document,
        };
    }

    /**
     * Resolves a path against the deployment base, avoiding double prefixes.
     * @param base - The normalized base.
     * @param path - An absolute URL or a path relative to the base.
     * @param trailing - Whether the result must end with a slash.
     * @returns The resolved URL.
     */
    protected static resolve(base: string, path: string, trailing: boolean): string {
        return Manifest.resolve(base, path, trailing);
    }

    /**
     * Maps a registration to a lifecycle status.
     * @param registration - The registration to inspect.
     * @returns The matching status.
     */
    protected static statusOf(registration: ServiceWorkerRegistration): PWA.Status {
        if (registration.waiting) return 'waiting';
        if (registration.installing) return 'installing';
        if (registration.active) return 'active';
        return 'idle';
    }

    /**
     * Updates the status and notifies listeners when it actually changed.
     * @param status - The new status.
     */
    protected setStatus(status: PWA.Status): void {
        if (this.vStatus === status) return;
        this.vStatus = status;
        this.emit('status', status, this.vRegistration);
    }

    /**
     * Installs host-level connectivity listeners.
     */
    private attachHost(): void {
        if (this.vOff.length > 0) return;
        const online = (): void => { this.emit('online'); };
        const offline = (): void => { this.emit('offline'); };
        this.vHost.addEventListener('online', online);
        this.vHost.addEventListener('offline', offline);
        this.vOff.push(
            () => this.vHost.removeEventListener('online', online),
            () => this.vHost.removeEventListener('offline', offline)
        );
    }

    /**
     * Watches lifecycle transitions of a registration.
     * @param registration - The registration to watch.
     */
    private watch(registration: ServiceWorkerRegistration): void {
        const onUpdateFound = (): void => { this.observeInstalling(registration); };
        const onControllerChange = (): void => {
            this.setStatus('active');
            this.emit('controller-change');
            this.emit('activated');
        };
        registration.addEventListener('updatefound', onUpdateFound);
        this.vHost.navigator.serviceWorker?.addEventListener('controllerchange', onControllerChange);
        this.vOff.push(
            () => registration.removeEventListener('updatefound', onUpdateFound),
            () => this.vHost.navigator.serviceWorker?.removeEventListener('controllerchange', onControllerChange)
        );
        this.observeInstalling(registration);
    }

    /**
     * Tracks an installing worker and announces a waiting update when applicable.
     * @param registration - The owning registration.
     */
    private observeInstalling(registration: ServiceWorkerRegistration): void {
        const worker = registration.installing;
        if (!worker) return;
        this.setStatus('installing');
        void this.configureWorker(worker);

        const onState = (): void => {
            if (worker.state === 'installed') {
                if (this.vHost.navigator.serviceWorker?.controller) {
                    this.setStatus('waiting');
                    this.update.announce({ worker, source: 'waiting' });
                } else {
                    this.setStatus('active');
                }
            }
        };
        worker.addEventListener('statechange', onState);
    }

    /**
     * Sends the configured update policy to a worker.
     * @param worker - The worker to configure.
     */
    private async configureWorker(worker: PwaWorkerLike): Promise<void> {
        try {
            await this.sendToWorker(worker, 'pwa:configure', {
                skipWaiting: this.update.options.skipWaiting ?? false,
            }, { timeout: Math.min(this.vTimeout, 1500) });
        } catch (error) {
            this.reportError(PwaError.Code.UPDATE, 'Unable to configure the service worker.', error);
        }
    }

    /**
     * Configures every worker reachable from the registration.
     * @param registration - The active registration.
     */
    private async configure(registration: ServiceWorkerRegistration): Promise<void> {
        const targets: PwaWorkerLike[] = [];
        for (const candidate of [registration.installing, registration.waiting, this.vHost.navigator.serviceWorker?.controller]) {
            if (candidate) targets.push(candidate);
        }
        for (const target of targets) await this.configureWorker(target);
    }
}

export namespace PWA {
    /** Integration options. All fields are optional for progressive enhancement. **/
    export interface Config {
        /** Set to false to disable every PWA operation. **/
        enabled?: boolean;
        /** Deployment base used to resolve manifest and worker URLs. **/
        base?: string;
        /** Web app manifest metadata. **/
        manifest?: Manifest;
        /** Worker registration descriptor. Required to register a worker. **/
        worker?: WorkerOptions;
        /** Update policy applied to the worker. **/
        update?: UpdateOptions;
        /** Default timeout for requests in milliseconds. **/
        timeout?: number;
    }

    /** Typed subset of the Web App Manifest used by VizUI. **/
    export type Manifest = Manifest.Manifest;

    /** Manifest options including the optional deployment base. **/
    export type ManifestOptions = Manifest.Options;

    /** A manifest icon entry. **/
    export type Icon = Manifest.Icon;

    /** Service Worker registration options. **/
    export interface WorkerOptions {
        /** Worker script URL, relative to `base` by default. **/
        url?: string;
        /** Worker scope, relative to `base` by default. **/
        scope?: string;
        type?: 'classic' | 'module';
        updateViaCache?: 'all' | 'imports' | 'none';
    }

    /** Worker options after normalization. **/
    export interface ResolvedWorkerOptions extends WorkerOptions {
        url: string;
        scope: string;
    }

    /** Application-controlled update policy. **/
    export interface UpdateOptions {
        /** Automatically activate a newly installed worker. Default: false. **/
        skipWaiting?: boolean;
        /** Maximum time spent looking for an update. Default: 5000 ms. **/
        timeout?: number;
    }

    /** Lifecycle states of the integration. **/
    export type Status = 'disabled' | 'idle' | 'installing' | 'waiting' | 'active' | 'unsupported' | 'error';

    /** Detected capabilities. **/
    export interface Features {
        serviceWorker: boolean;
        notifications: boolean;
        push: boolean;
    }

    /** Information about a detected update. **/
    export interface UpdateInfo {
        source: 'waiting' | 'check';
        worker?: ServiceWorker;
        version?: string;
    }

    /** Environment abstraction used by the integration. **/
    export interface Host {
        navigator: {
            serviceWorker?: ServiceWorkerContainer;
            onLine?: boolean;
        };
        Notification?: typeof Notification;
        PushManager?: typeof PushManager;
        addEventListener(type: string, listener: (event: Event) => void): void;
        removeEventListener(type: string, listener: (event: Event) => void): void;
        document?: Document;
    }

    /** Inert transport used when PWA was disabled by configuration. **/
    export class DisabledTransport implements Channel.Transport {
        /** Never post a message. **/
        public post(_message: Protocol.Message): void { /* Disabled. */ }

        /** Never attach a listener. **/
        public listen(_handler: (message: Protocol.Message) => void): () => void {
            return () => undefined;
        }

        /** Always reports that no endpoint is available. **/
        public available(): boolean { return false; }
    }

    /** Message transport bound to the page's controlling worker. **/
    export class PageTransport implements Channel.Transport {
        /** The host providing the Service Worker container. **/
        private readonly vHost: Host;

        /**
         * Creates the page transport.
         * @param host - The host providing `navigator.serviceWorker`.
         */
        public constructor(host: Host) {
            this.vHost = host;
        }

        /**
         * Posts a protocol message to the controlling worker. When no worker
         * controls the page the message has no destination and is dropped.
         * @param message - The message to send.
         */
        public post(message: Protocol.Message): void {
            this.vHost.navigator.serviceWorker?.controller?.postMessage(message);
        }

        /**
         * Listens for protocol messages from the worker.
         * @param handler - The channel dispatcher.
         * @returns The unsubscribe function.
         */
        public listen(handler: (message: Protocol.Message) => void): () => void {
            const container = this.vHost.navigator.serviceWorker;
            if (!container) return () => undefined;
            const listener = (event: Event): void => {
                const data = (event as Event & { data?: unknown }).data;
                if (Protocol.isMessage(data)) handler(data);
            };
            container.addEventListener('message', listener);
            return () => container.removeEventListener('message', listener);
        }

        /** Whether a worker currently controls the page. **/
        public available(): boolean {
            return Boolean(this.vHost.navigator.serviceWorker?.controller);
        }
    }

    /** Events emitted by the application integration. **/
    export type EventMap = {
        status: [status: PWA.Status, registration: ServiceWorkerRegistration | null];
        ready: [registration: ServiceWorkerRegistration];
        update: [info: PWA.UpdateInfo];
        activated: [];
        'controller-change': [];
        online: [];
        offline: [];
        error: [error: PwaError];
    };
}

export default PWA;
