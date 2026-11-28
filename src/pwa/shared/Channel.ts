/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Correlated request/event channel shared by page and worker.
 * @license Apache-2.0
 */

import Protocol from '../protocol/Protocol.js';

import PwaError from './PwaError.js';

/**
 * Message channel with two independent contracts: two-way requests and one-way
 * events. It owns correlation ids, timeouts and listener cleanup so both
 * contexts behave identically.
 */
export class Channel<Requests extends object = Channel.Contracts, Events extends object = Channel.EventContracts> {
    /** The transport used to post and receive messages. **/
    private readonly vTransport: Channel.Transport;

    /** Channel defaults. **/
    private readonly vOptions: Channel.Options;

    /** Removes the transport listener on close. **/
    private readonly vUnlisten: () => void;

    /** Requests waiting for a response. **/
    private readonly vPending = new Map<string, Channel.Pending>();

    /** Request handlers, keyed by name. **/
    private readonly vHandlers = new Map<string, Set<Channel.RequestHandler>>();

    /** One-way event listeners, keyed by name. **/
    private readonly vListeners = new Map<string, Set<Channel.EventListener>>();

    /** Whether the channel has been closed. **/
    private vClosed = false;

    /**
     * Creates a channel over an existing transport.
     * @param transport - The page or worker transport.
     * @param options - Default timeout and error reporting.
     */
    public constructor(transport: Channel.Transport, options: Channel.Options = {}) {
        this.vTransport = transport;
        this.vOptions = options;
        this.vUnlisten = transport.listen((message) => { void this.receive(message); });
    }

    /**
     * Sends a request and waits for its correlated response.
     * @param name - The request name.
     * @param data - The request payload.
     * @param options - Per-request timeout and target client.
     * @returns The response payload.
     */
    public send<K extends keyof Requests>(
        name: K,
        data: Channel.RequestData<Requests, K>,
        options: Channel.SendOptions = {}
    ): Promise<Channel.ResponseData<Requests, K>> {
        if (this.vClosed) return Promise.reject(new PwaError(PwaError.Code.PROTOCOL, 'The PWA channel is closed.'));
        if (this.vTransport.available && !this.vTransport.available()) return Promise.reject(new PwaError(PwaError.Code.REQUEST, 'No active PWA endpoint is available.'));

        const id = Protocol.createId();
        const timeout = options.timeout ?? this.vOptions.timeout ?? 5000;
        const key = String(name);

        return new Promise<Channel.ResponseData<Requests, K>>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.vPending.delete(id);
                reject(new PwaError(PwaError.Code.TIMEOUT, `PWA request "${key}" timed out after ${timeout} ms.`));
            }, timeout);

            this.vPending.set(id, { resolve, reject, timer, });

            const fail = (error: unknown): void => {
                clearTimeout(timer);
                this.vPending.delete(id);
                reject(new PwaError(PwaError.Code.REQUEST, `Unable to send PWA request "${key}".`, error));
            };

            try {
                const result = this.vTransport.post({
                    channel: Protocol.CHANNEL,
                    kind: 'request',
                    id,
                    name: key,
                    data,
                    ... options.clientId
                        ? { clientId: options.clientId }
                        : {},
                });

                if (result) void result.catch(fail);
            } catch (error) { fail(error); }
        });
    }

    /**
     * Registers a handler for a request name. The first registered handler answers.
     * @param name - The request name.
     * @param handler - The function producing the response.
     * @returns A function that removes this handler.
     */
    public handle<K extends keyof Requests>(
        name: K,
        handler: Channel.RequestHandler<
            Channel.RequestData<Requests, K>,
            Channel.ResponseData<Requests, K>
        >
    ): () => void {
        const key = String(name);
        const handlers = this.vHandlers.get(key) ?? new Set<Channel.RequestHandler>();
        const entry = handler as Channel.RequestHandler;
        handlers.add(entry);
        this.vHandlers.set(key, handlers);
        return () => {
            handlers.delete(entry);
            if (handlers.size === 0) this.vHandlers.delete(key);
        };
    }

    /**
     * Registers a listener for one-way events.
     * @param name - The event name.
     * @param listener - The listener receiving the payload.
     * @returns A function that removes this listener.
     */
    public on<K extends keyof Events>(
        name: K,
        listener: Channel.EventListener<Channel.EventData<Events, K>>
    ): () => void {
        const key = String(name);
        const listeners = this.vListeners.get(key) ?? new Set<Channel.EventListener>();
        const entry = listener as Channel.EventListener;
        listeners.add(entry);
        this.vListeners.set(key, listeners);
        return () => {
            listeners.delete(entry);
            if (listeners.size === 0) this.vListeners.delete(key);
        };
    }

    /**
     * Emits a one-way event to the other context.
     * @param name - The event name.
     * @param data - The event payload.
     * @param options - Optional target client.
     */
    public emit<K extends keyof Events>(
        name: K,
        data: Channel.EventData<Events, K>,
        options: Channel.SendOptions = {}
    ): void {
        void this.post({
            channel: Protocol.CHANNEL,
            kind: 'event',
            name: String(name),
            data,
            ...(options.clientId ? { clientId: options.clientId } : {}),
        });
    }

    /**
     * Notifies local listeners without posting a message.
     * @param name - The event name.
     * @param data - The event payload.
     * @param clientId - The originating client, when known.
     */
    public notify(name: string, data: unknown, clientId?: string): void {
        const listeners = this.vListeners.get(name);
        if (!listeners) return;
        const payload: Channel.EventPayload = { data, ...(clientId ? { clientId } : {}) };
        for (const listener of Array.from(listeners)) {
            try { listener(payload); }
            catch (error) { this.vOptions.onError?.(error); }
        }
    }

    /** Rejects pending requests, releases listeners and stops receiving messages. **/
    public close(): void {
        if (this.vClosed) return;
        this.vClosed = true;
        this.vUnlisten();
        for (const pending of this.vPending.values()) {
            clearTimeout(pending.timer);
            pending.reject(new PwaError(PwaError.Code.PROTOCOL, 'The PWA channel was closed before a response arrived.'));
        }
        this.vPending.clear();
        this.vHandlers.clear();
        this.vListeners.clear();
    }

    /**
     * Dispatches an incoming message.
     * @param message - The validated message.
     */
    private async receive(message: Protocol.Message): Promise<void> {
        try {
            if (message.kind === 'response') return this.resolve(message);
            if (message.kind === 'event') return this.notify(message.name, message.data, message.clientId);
            await this.answer(message);
        } catch (error) {
            this.vOptions.onError?.(error);
        }
    }

    /**
     * Answers an incoming request.
     * @param message - The request to answer.
     */
    private async answer(message: Protocol.Message.Request): Promise<void> {
        const [handler] = this.vHandlers.get(message.name) ?? [];
        if (!handler) {
            await this.post({
                channel: Protocol.CHANNEL,
                kind: 'response',
                id: message.id,
                ok: false,
                error: PwaError.serialize(new PwaError(PwaError.Code.REQUEST, `No handler for PWA request "${message.name}".`)),
            });
            return;
        }

        try {
            const data = await handler({ data: message.data, clientId: message.clientId });
            await this.post({ channel: Protocol.CHANNEL, kind: 'response', id: message.id, ok: true, data });
        } catch (error) {
            await this.post({
                channel: Protocol.CHANNEL,
                kind: 'response',
                id: message.id,
                ok: false,
                error: PwaError.serialize(error),
            });
        }
    }

    /**
     * Settles a pending request with its response.
     * @param message - The response message.
     */
    private resolve(message: Protocol.Message.Response): void {
        const pending = this.vPending.get(message.id);
        if (!pending) return;

        const settle = (finish: () => void): void => {
            clearTimeout(pending.timer);
            this.vPending.delete(message.id);
            finish();
        };

        if (message.ok) {
            settle(() => pending.resolve(message.data));
            return;
        }

        let failure: Error;
        try { failure = Protocol.reviveError(message.error); }
        catch (cause) { failure = new PwaError(PwaError.Code.PROTOCOL, 'Malformed PWA error response.', cause); }
        settle(() => pending.reject(failure));
    }

    /**
     * Posts a message, reporting transport failures through `onError`.
     * @param message - The message to post.
     */
    private async post(message: Protocol.Message): Promise<void> {
        try { await this.vTransport.post(message); }
        catch (error) { this.vOptions.onError?.(error); }
    }
}

export namespace Channel {
    /** A request/response contract map. **/
    export interface Contracts {
        [name: string]: { request: unknown; response: unknown };
    }

    /** A one-way event contract map. **/
    export interface EventContracts {
        [name: string]: unknown;
    }

    /** Extracts the payload of a typed request contract entry. Built-ins win. **/
    export type RequestData<Contracts, K extends keyof Contracts> = K extends keyof Protocol.BuiltinRequests
        ? Protocol.BuiltinRequests[K]['request']
        : Contracts[K] extends { request: infer Data } ? Data : never;

    /** Extracts the payload of a typed response contract entry. Built-ins win. **/
    export type ResponseData<Contracts, K extends keyof Contracts> = K extends keyof Protocol.BuiltinRequests
        ? Protocol.BuiltinRequests[K]['response']
        : Contracts[K] extends { response: infer Data } ? Data : never;

    /** Extracts the payload of a typed event contract entry. **/
    export type EventData<Contracts, K extends keyof Contracts> = Contracts[K];

    /** The minimal transport required by a channel. **/
    export interface Transport {
        /** Sends a message to the other context. May be asynchronous in a worker. **/
        post(message: Protocol.Message): void | Promise<void>;
        /** Subscribes to incoming messages; returns the unsubscribe function. **/
        listen(handler: (message: Protocol.Message) => void): () => void;
        /** When present, a false value rejects sends immediately. **/
        available?(): boolean;
    }

    /** Channel defaults. **/
    export interface Options {
        /** Default timeout in milliseconds. **/
        timeout?: number;
        /** Reports transport, listener and serialization failures. **/
        onError?: (error: unknown) => void;
    }

    /** Per-send options. **/
    export interface SendOptions {
        /** Overrides the default timeout for a request. **/
        timeout?: number;
        /** Targets a specific client when sending from a Service Worker. **/
        clientId?: string;
    }

    /** The payload received by a request handler. **/
    export interface Payload<T = unknown> {
        data: T;
        clientId?: string;
    }

    /** A request handler. It may be synchronous or asynchronous. **/
    export type RequestHandler<Request = unknown, Response = unknown> = (payload: Payload<Request>) => Response | Promise<Response>;

    /** A one-way event listener. **/
    export type EventListener<T = unknown> = (payload: Payload<T>) => void;

    /** Alias used for the locally notified payload. **/
    export type EventPayload<T = unknown> = Payload<T>;

    /** A pending request and its timeout handle. **/
    export interface Pending {
        resolve(value: unknown): void;
        reject(error: unknown): void;
        timer: ReturnType<typeof setTimeout>;
    }
}

export default Channel;
