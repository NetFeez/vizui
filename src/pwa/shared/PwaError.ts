/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Typed error carried across the page and Service Worker boundary.
 * @license Apache-2.0
 */

import type Protocol from '../protocol/Protocol.js';

/** Error raised by any PWA integration layer. **/
export class PwaError extends Error {
    /** The failure category, safe to serialize across contexts. **/
    public readonly code: PwaError.Code;

    /**
     * Creates a PWA error.
     * @param code - The failure category.
     * @param message - The human readable description.
     * @param cause - The original error, when there is one.
     */
    public constructor(code: PwaError.Code, message: string, cause?: unknown) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = 'PwaError';
        this.code = code;
    }

    /**
     * Converts an unknown failure into a serializable shape.
     * @param error - The caught value.
     * @returns A plain object safe to send with `postMessage`.
     */
    public static serialize(error: unknown): Protocol.SerializedError {
        if (error instanceof Error) {
            const code = 'code' in error && PwaError.isCode(error.code) ? error.code : PwaError.Code.PROTOCOL;
            return { name: error.name, message: error.message, code, ...(error.stack ? { stack: error.stack } : {}) };
        }
        return { name: 'Error', message: String(error), code: PwaError.Code.PROTOCOL };
    }
}

export namespace PwaError {
    /** The failure categories exposed by the PWA API. **/
    export enum Code {
        CAPABILITY = 'capability',
        REGISTRATION = 'registration',
        REQUEST = 'request',
        EVENT = 'event',
        UPDATE = 'update',
        PUSH = 'push',
        NOTIFICATION = 'notification',
        CACHE = 'cache',
        TIMEOUT = 'timeout',
        PROTOCOL = 'protocol',
    }

    /**
     * Checks whether a value is a valid error code.
     * @param value - The value to check.
     * @returns Whether the value belongs to `Code`.
     */
    export function isCode(value: unknown): value is Code {
        return typeof value === 'string' && CODES.has(value);
    }

    const CODES = new Set<string>(Object.values(Code));
}

export default PwaError;
