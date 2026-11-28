/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Wire format shared by the page and the Service Worker.
 * @license Apache-2.0
 */

import PwaError from '../shared/PwaError.js';

export namespace Protocol {
    /** Prefix that marks a message as belonging to VizUI's PWA channel. **/
    export const CHANNEL = 'vizui-pwa';

    /** Structured messages exchanged between the page and the worker. **/
    export namespace Message {
        /** Fields shared by every protocol message. **/
        export interface Base {
            channel: typeof CHANNEL;
            kind: 'request' | 'response' | 'event';
        }

        /** Fields shared by messages that name a custom request or event. **/
        export interface ClientBase extends Base {
            name: string;
            clientId?: string;
        }

        /** A two-way request. The sender waits for a correlated response. **/
        export interface Request extends ClientBase {
            kind: 'request';
            id: string;
            data: unknown;
        }

        /** The two mutually exclusive shapes of a request response. **/
        export namespace Response {
            /** Fields shared by every response. **/
            export interface Base extends Message.Base {
                kind: 'response';
                id: string;
                ok: boolean;
            }

            /** A successful response carrying its payload. **/
            export interface Ok extends Base {
                ok: true;
                data: unknown;
            }

            /** A failed response carrying a serializable error. **/
            export interface Error extends Base {
                ok: false;
                error: SerializedError;
            }
        }

        /** Every valid response shape. **/
        export type Response = Response.Ok | Response.Error;

        /** A one-way notification. No reply is expected. **/
        export interface Event extends ClientBase {
            kind: 'event';
            data: unknown;
        }
    }

    /** Every message accepted by the channel. **/
    export type Message = Message.Request | Message.Response | Message.Event;

    /** Serializable representation of a failure. **/
    export interface SerializedError {
        name: string;
        message: string;
        code?: PwaError.Code;
        stack?: string;
    }

    /** Built-in requests understood by every VizUI Service Worker runtime. **/
    export interface BuiltinRequests {
        'pwa:configure': { request: { skipWaiting: boolean }; response: { configured: boolean } };
        'pwa:skip-waiting': { request: Record<string, never>; response: { skipped: boolean } };
    }

    /**
     * Produces monotonically increasing identifiers for this realm.
     * @yields A new correlation id.
     */
    export function * idGenerator(discriminator?: string): Generator<string, never, unknown> {
        let sequence = 0;
        while (true) { sequence += 1; yield `${Date.now().toString(36)}-${sequence.toString(36)}${discriminator ? `-${discriminator}` : ''}`; }
    }

    /** The single generator instance backing `createId`. **/
    const idGeneratorInstance = idGenerator();

    /**
     * Creates a correlation id unique inside this realm.
     * @returns A new id.
     */
    export function createId(): string {
        return idGeneratorInstance.next().value;
    }

    /**
     * Validates a serializable error received from the other context.
     * @param value - The value to inspect.
     * @returns Whether the value is a `SerializedError`.
     */
    function isSerializedError(value: unknown): value is SerializedError {
        if (typeof value !== 'object' || value === null) return false;
        const error = value as Partial<SerializedError>;
        if (typeof error.name !== 'string' || typeof error.message !== 'string') return false;
        if (error.code !== undefined && !PwaError.isCode(error.code)) return false;
        if (error.stack !== undefined && typeof error.stack !== 'string') return false;
        return true;
    }

    /**
     * Validates an incoming value before it enters the channel. The response
     * branch is checked so the discriminated union stays truthful at runtime.
     * @param value - The received value.
     * @returns Whether the value is a `PwaProtocol.Message`.
     */
    export function isMessage(value: unknown): value is Message {
        if (typeof value !== 'object' || value === null) return false;
        const message = value as {
            channel?: unknown;
            kind?: unknown;
            id?: unknown;
            name?: unknown;
            data?: unknown;
            error?: unknown;
            ok?: unknown;
            clientId?: unknown;
        };
        if (message.channel !== CHANNEL) return false;
        if (message.kind === 'request' || message.kind === 'event') {
            if (message.clientId !== undefined && (typeof message.clientId !== 'string' || message.clientId === '')) {
                return false;
            }
        }

        if (message.kind === 'request') {
            return typeof message.id === 'string' && typeof message.name === 'string' && 'data' in message;
        }
        if (message.kind === 'response') {
            if (typeof message.id !== 'string' || typeof message.ok !== 'boolean') return false;
            return message.ok ? 'data' in message : isSerializedError(message.error);
        }
        if (message.kind === 'event') {
            return typeof message.name === 'string' && 'data' in message;
        }
        return false;
    }

    /**
     * Restores a serializable error received from the other side.
     * @param serialized - The serialized error.
     * @returns A real Error, using `protocol` when the serialized code is invalid.
     */
    export function reviveError(serialized: SerializedError): Error {
        const code = serialized.code && PwaError.isCode(serialized.code) ? serialized.code : PwaError.Code.PROTOCOL;
        const error = new PwaError(code, serialized.message);
        error.name = serialized.name || error.name;
        if (serialized.stack) error.stack = serialized.stack;
        return error;
    }
}

export default Protocol;
