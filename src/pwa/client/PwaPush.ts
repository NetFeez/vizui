/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Push subscription management under explicit developer control.
 * @license Apache-2.0
 */

import Channel from '../shared/Channel.js';
import PwaError from '../shared/PwaError.js';

import type { PWA } from './PWA.js';

/** Push API surface of the application integration. **/
export class PwaPush<
    Requests extends object = Channel.Contracts,
    Events extends object = Channel.EventContracts
> {
    /** The owning integration. **/
    private readonly vPwa: PWA<Requests, Events>;

    /**
     * Creates the push API.
     * @param pwa - The owning integration.
     */
    public constructor(pwa: PWA<Requests, Events>) {
        this.vPwa = pwa;
    }

    /** Whether Push and notifications are usable in this environment. **/
    public get supported(): boolean { return this.vPwa.enabled && this.vPwa.features.push; }

    /** Current notification permission, or null where the API is absent. **/
    public get permission(): NotificationPermission | null {
        return this.vPwa.host.Notification?.permission ?? null;
    }

    /**
     * Creates a push subscription. Permission is requested here, never during
     * application or worker startup.
     * @param options - Standard Push subscription options, including the VAPID key.
     * @returns The browser-issued subscription, ready to be sent to a server.
     * @throws `PwaError` when Push is unsupported, permission is denied or no
     * registration can be obtained.
     */
    public async subscribe(options: PushSubscriptionOptionsInit = { userVisibleOnly: true }): Promise<PushSubscription> {
        if (!this.vPwa.enabled) throw new PwaError(PwaError.Code.CAPABILITY, 'The PWA integration is disabled.');
        const NotificationApi = this.vPwa.host.Notification;
        if (!this.supported || !NotificationApi) {
            throw new PwaError(PwaError.Code.CAPABILITY, 'Push or Notifications is not available in this environment.');
        }
        if (NotificationApi.permission !== 'granted') {
            const permission = await NotificationApi.requestPermission();
            if (permission !== 'granted') throw new PwaError(PwaError.Code.PUSH, 'Notification permission was denied.');
        }

        const registration = this.vPwa.registration ?? await this.vPwa.register();
        if (!registration?.pushManager) throw new PwaError(PwaError.Code.PUSH, 'This registration has no PushManager.');
        return registration.pushManager.subscribe(options);
    }

    /**
     * Cancels the current push subscription.
     * @returns Whether a subscription was removed.
     */
    public async unsubscribe(): Promise<boolean> {
        if (!this.vPwa.enabled) return false;
        const manager = this.vPwa.registration?.pushManager;
        if (!manager) return false;
        const subscription = await manager.getSubscription();
        if (!subscription) return false;
        return subscription.unsubscribe();
    }
}

export default PwaPush;
