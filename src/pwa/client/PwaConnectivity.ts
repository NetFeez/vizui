/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Read-only connectivity state exposed by the PWA integration.
 * @license Apache-2.0
 */

import Channel from '../shared/Channel.js';

import type { PWA } from './PWA.js';

/** Connectivity state of the host. **/
export class PwaConnectivity<
    Requests extends object = Channel.Contracts,
    Events extends object = Channel.EventContracts
> {
    /** The owning integration. **/
    private readonly vPwa: PWA<Requests, Events>;

    /**
     * Creates the connectivity view.
     * @param pwa - The owning integration.
     */
    public constructor(pwa: PWA<Requests, Events>) {
        this.vPwa = pwa;
    }

    /** Whether the browser reports an online connection. **/
    public get online(): boolean { return this.vPwa.host.navigator.onLine !== false; }

    /** Whether the browser reports an offline connection. **/
    public get offline(): boolean { return !this.online; }
}

export default PwaConnectivity;
