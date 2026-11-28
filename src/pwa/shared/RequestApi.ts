/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Public request API shared by the application and the worker.
 * @license Apache-2.0
 */

import type Protocol from '../protocol/Protocol.js';

import Channel from './Channel.js';

/** Two-way request surface. `send` waits; `handle` answers. **/
export class RequestApi<
    Requests extends object = Channel.Contracts,
    Events extends object = Channel.EventContracts
> {
    /** The underlying channel. **/
    private readonly vChannel: Channel<Requests & Protocol.BuiltinRequests, Events>;

    /**
     * Creates the request surface over a channel.
     * @param channel - The shared channel instance.
     */
    public constructor(channel: Channel<Requests & Protocol.BuiltinRequests, Events>) {
        this.vChannel = channel;
    }

    /**
     * Sends a request and waits for its response.
     * @param name - The request name.
     * @param data - The request payload.
     * @param options - Timeout and target client.
     * @returns The response payload.
     */
    public send<K extends keyof Requests>(
        name: K,
        data: Channel.RequestData<Requests, K>,
        options?: Channel.SendOptions
    ): Promise<Channel.ResponseData<Requests, K>> {
        return this.vChannel.send<keyof (Requests & Protocol.BuiltinRequests) & K>(name, data, options);
    }

    /**
     * Answers a request by name. The first registered handler answers.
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
        return this.vChannel.handle<keyof (Requests & Protocol.BuiltinRequests) & K>(name, handler);
    }
}

export default RequestApi;
