/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Explicit update detection, activation and visual prompt.
 * @license Apache-2.0
 */

import Element from '../../core/element/Element.js';

import Channel from '../shared/Channel.js';
import PwaError from '../shared/PwaError.js';

import type { PWA } from './PWA.js';

/** Update lifecycle owned by the application, never triggered on import. **/
export class PwaUpdate<Requests extends object = Channel.Contracts, Events extends object = Channel.EventContracts> {
    public readonly options: PWA.UpdateOptions;
    private readonly vDismissed = new WeakSet<object>();
    private readonly vPwa: PWA<Requests, Events>;

    private vNotice: PwaUpdate.Notice | null = null;

    /**
     * Creates the update API.
     * @param pwa - The owning integration.
     * @param options - Normalized update options.
     */
    public constructor(pwa: PWA<Requests, Events>, options: PWA.UpdateOptions) {
        this.vPwa = pwa;
        this.options = options;
    }

    /**
     * Looks for an available update. Detection is not instant: the request asks
     * the browser to check and waits for a worker to reach `installed`.
     * @param options - Per-check timeout override.
     * @returns Update information, or null when none was detected in time.
     */
    public async check(options: { timeout?: number } = {}): Promise<PWA.UpdateInfo | null> {
        if (!this.vPwa.enabled) return null;
        const registration = this.vPwa.registration;
        if (!registration) return null;
        if (this.isWaiting(registration.waiting)) return { source: 'waiting', worker: registration.waiting! };

        const timeout = options.timeout ?? this.options.timeout ?? 5000;
        return new Promise<PWA.UpdateInfo | null>((resolve) => {
            const offs: Array<() => void> = [];
            let settled = false;
            const timer = setTimeout(() => finish(null), timeout);

            const watch = (worker: ServiceWorker): void => {
                const onState = (): void => {
                    if (worker.state !== 'installed') return;
                    if (this.vPwa.host.navigator.serviceWorker?.controller) finish({ source: 'check', worker });
                    else finish(null);
                };
                worker.addEventListener('statechange', onState);
                offs.push(() => worker.removeEventListener('statechange', onState));
            };

            const onFound = (): void => {
                const worker = registration.installing;
                if (worker && !this.isWaiting(worker)) watch(worker);
            };
            registration.addEventListener('updatefound', onFound);
            offs.push(() => registration.removeEventListener('updatefound', onFound));
            if (registration.installing) watch(registration.installing);

            function finish(value: PWA.UpdateInfo | null): void {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                for (const off of offs) off();
                resolve(value);
            }

            void registration.update().catch((error: unknown) => {
                this.vPwa.reportError(PwaError.Code.UPDATE, 'Unable to check for updates.', error);
                finish(null);
            });
        });
    }

    /**
     * Activates the waiting worker. It never reloads the page: the application
     * decides what to do after `controller-change`.
     * @returns A promise resolving when the new worker takes control.
     * @throws `PwaError` when no update is waiting or activation times out.
     */
    public async apply(): Promise<void> {
        if (!this.vPwa.enabled) throw new PwaError(PwaError.Code.CAPABILITY, 'The PWA integration is disabled.');
        const registration = this.vPwa.registration;
        const worker = registration?.waiting;
        if (!worker) throw new PwaError(PwaError.Code.UPDATE, 'No update is waiting.');

        const container = this.vPwa.host.navigator.serviceWorker;
        if (!container) throw new PwaError(PwaError.Code.CAPABILITY, 'No Service Worker container is available.');
        const workerContainer: ServiceWorkerContainer = container;

        const controllerBefore = workerContainer.controller;
        return new Promise<void>((resolve, reject) => {
            function finish(error?: unknown): void {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                workerContainer.removeEventListener('controllerchange', onChange);
                if (error) reject(error);
                else resolve();
            }

            let settled = false;
            const onChange = (): void => { finish(); };
            const timer = setTimeout(() => {
                finish(new PwaError(PwaError.Code.TIMEOUT, 'The update was sent but no controller change was observed.'));
            }, this.options.timeout ?? 5000);

            workerContainer.addEventListener('controllerchange', onChange);
            void this.vPwa.sendToWorker(worker, 'pwa:skip-waiting', {}, { timeout: this.options.timeout }).then(
                () => {
                    this.vDismissed.delete(worker);
                    if (workerContainer.controller !== controllerBefore) finish();
                },
                (error: unknown) => { finish(error); }
            );
        });
    }

    /** Forgets the current update prompt decision. **/
    public dismiss(): void {
        if (!this.vPwa.enabled) return;
        const worker = this.vPwa.registration?.waiting;
        if (worker) this.vDismissed.add(worker);
        this.vNotice?.close();
        this.vNotice = null;
    }

    /**
     * Shows a small VizUI-based banner for an available update.
     * @param title - The message shown to the user.
     * @param action - The label of the update button.
     * @param onClick - Called when the user accepts the update.
     * @returns A handle that can close the banner early.
     */
    public notify(title: string, action: string, onClick: () => void): PwaUpdate.Notice {
        if (!this.vPwa.enabled) throw new PwaError(PwaError.Code.CAPABILITY, 'The PWA integration is disabled.');
        const documentHost = this.vPwa.host.document ?? globalThis.document;
        if (!documentHost) throw new PwaError(PwaError.Code.NOTIFICATION, 'No document is available for an update prompt.');
        this.vNotice?.close();

        const root = Element.new('aside', {
            attributes: { role: 'status', 'aria-live': 'polite', class: 'vizui-pwa-update' },
        });
        const message = Element.new('span', { text: title });
        const accept = Element.new('button', { text: action });
        const later = Element.new('button', { text: 'Dismiss' });

        const notice = new PwaUpdate.Notice(root, () => {
            if (this.vNotice === notice) this.vNotice = null;
        });
        accept.on('click', () => { notice.close(); onClick(); });
        later.on('click', () => { this.dismiss(); notice.close(); });
        root.append(message, accept, later);
        documentHost.body.append(root.root);
        this.vNotice = notice;
        return notice;
    }

    /**
     * Announces an available update through the local event surface.
     * @param info - The detected update.
     */
    public announce(info: PWA.UpdateInfo): void {
        if (!this.vPwa.enabled) return;
        if (info.worker && this.isWaiting(info.worker)) return;
        this.vPwa.event.local('update-available', { version: info.version ?? null });
    }

    /**
     * Checks whether a worker came from a dismissed prompt.
     * @param worker - The worker to check.
     * @returns Whether it was dismissed.
     */
    private isWaiting(worker: ServiceWorker | null | undefined): boolean {
        return worker !== null && worker !== undefined && this.vDismissed.has(worker);
    }
}

export namespace PwaUpdate {
    /** Handle for the visual update prompt. **/
    export class Notice {
        /** Creates a notice handle.
         * @param root - The rendered banner.
         * @param onClose - Callback invoked once when it closes.
         */
        public constructor(
            private readonly vRoot: Element,
            private readonly vOnClose: () => void
        ) {}

        /** Removes the banner from the DOM and releases its listeners. **/
        public close(): void {
            this.vRoot.remove();
            void this.vRoot.destroy();
            this.vOnClose();
        }
    }
}

export default PwaUpdate;
