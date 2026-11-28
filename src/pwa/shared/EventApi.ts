/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Public event API shared by the application and the worker.
 * @license Apache-2.0
 */

import Channel from './Channel.js';

/** One-way event surface. `send` emits; `on` listens. **/
export class EventApi<
    Events extends object = Channel.EventContracts,
    Requests extends object = Channel.Contracts
> {
    /** Custom event names. **/
    private readonly vChannel: Channel<Requests, Events>;

    /** Registration of native lifecycle events, when the host provides it. **/
    private readonly vNative: EventApi.NativeRegistrar | null;

    /**
     * Creates the event surface over a channel.
     * @param channel - The shared channel instance.
     * @param native - Optional registrar for native worker/page events.
     */
    public constructor(channel: Channel<Requests, Events>, native: EventApi.NativeRegistrar | null = null) {
        this.vChannel = channel;
        this.vNative = native;
    }

    /**
     * Listens to a custom event, or to a native event when the host provides one.
     * Native listeners receive the native event object itself, so `waitUntil`
     * and `respondWith` keep their browser semantics.
     * @param name - The event name.
     * @param listener - The listener to register.
     * @returns A function that removes the listener.
     */
    public on<K extends keyof EventApi.NativeEvents>(name: K, listener: (event: EventApi.NativeEvents[K]) => void): () => void;
    public on<K extends keyof Events>(
        name: K,
        listener: Channel.EventListener<Channel.EventData<Events, K>>
    ): () => void;
    public on(name: string, listener: (value: never) => void): () => void {
        if (this.vNative && EventApi.NATIVE_NAMES.has(name)) {
            return this.vNative(name, listener as (event: never) => void);
        }
        return this.vChannel.on(name as keyof Events, listener as Channel.EventListener);
    }

    /**
     * Emits a one-way event to the other context.
     * @param name - The event name.
     * @param data - The event payload.
     * @param options - Optional target client.
     */
    public send<K extends keyof Events>(
        name: K,
        data: Channel.EventData<Events, K>,
        options?: Channel.SendOptions
    ): void {
        this.vChannel.emit(name, data, options);
    }

    /**
     * Notifies local listeners only. No message crosses the boundary.
     * @param name - The event name.
     * @param data - The event payload.
     */
    public local(name: string, data: unknown): void {
        this.vChannel.notify(name, data);
    }
}

export namespace EventApi {
    /** Minimal shape shared by native lifecycle events. **/
    export interface NativeEvent {
        /** Keeps the worker alive until the promise settles. **/
        waitUntil(promise: Promise<unknown>): void;
    }

    /** Native fetch event shape used by router integrations. **/
    export interface NativeFetchEvent extends NativeEvent {
        /** The request being intercepted. **/
        request: Request;
        /** Provides the response for the intercepted request. **/
        respondWith(response: Response | Promise<Response>): void;
    }

    /** Native message event shape. **/
    export interface NativeMessageEvent extends NativeEvent {
        /** The structured-cloned payload. **/
        data: unknown;
        /** The posting client, when available. **/
        source?: { id?: string } | null;
    }

    /** Native events exposed through `event.on`. **/
    export interface NativeEvents {
        install: NativeEvent;
        activate: NativeEvent;
        fetch: NativeFetchEvent;
        push: NativeEvent;
        notificationclick: NativeEvent;
        message: NativeMessageEvent;
    }

    /** Registrar supplied by the worker runtime. **/
    export type NativeRegistrar = (name: string, listener: (event: never) => void) => () => void;

    /** Names handled by the native registrar instead of the message channel. **/
    export const NATIVE_NAMES = new Set<string>([
        'install', 'activate', 'fetch', 'push', 'notificationclick', 'message',
    ]);
}

export default EventApi;
