/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Transport bound to one worker, including waiting workers.
 * @license Apache-2.0
 */

import Protocol from '../protocol/Protocol.js';

import type Channel from '../shared/Channel.js';

/** Minimal worker surface required by the transport. **/
export interface PwaWorkerLike {
    /** Sends a structured-clonable message. **/
    postMessage(message: unknown): void;
    /** Worker state, used by the update lifecycle. **/
    state?: string;
    /** Subscribes to worker state changes. **/
    addEventListener(type: string, listener: (event: Event) => void): void;
    /** Removes a worker state listener. **/
    removeEventListener(type: string, listener: (event: Event) => void): void;
}

/** Minimal container surface that receives worker replies. **/
export interface PwaWorkerContainer {
    /** Subscribes to messages sent by any worker to this page. **/
    addEventListener(type: string, listener: (event: Event) => void): void;
    /** Removes a container message listener. **/
    removeEventListener(type: string, listener: (event: Event) => void): void;
}

/**
 * One-worker message transport used for configuration and update activation.
 * Replies arrive on the ServiceWorkerContainer, not on the ServiceWorker object.
 **/
export class WorkerTransport implements Channel.Transport {
    /** The target worker. **/
    private readonly vWorker: PwaWorkerLike;

    /** The page-side container that receives worker replies. **/
    private readonly vContainer: PwaWorkerContainer | undefined;

    /**
     * Creates a transport for a specific worker.
     * @param worker - The worker that receives requests.
     * @param container - The container that receives its replies.
     */
    public constructor(worker: PwaWorkerLike, container?: PwaWorkerContainer) {
        this.vWorker = worker;
        this.vContainer = container;
    }

    /**
     * Posts a protocol message to the worker.
     * @param message - The message to send.
     */
    public post(message: Protocol.Message): void {
        this.vWorker.postMessage(message);
    }

    /**
     * Listens for replies from workers. Correlation ids keep channels isolated.
     * @param handler - The channel dispatcher.
     * @returns The unsubscribe function.
     */
    public listen(handler: (message: Protocol.Message) => void): () => void {
        const container = this.vContainer;
        if (!container) return () => undefined;
        const listener = (event: Event): void => {
            const data = (event as Event & { data?: unknown }).data;
            if (Protocol.isMessage(data)) handler(data);
        };
        container.addEventListener('message', listener);
        return () => container.removeEventListener('message', listener);
    }
}

export default WorkerTransport;
