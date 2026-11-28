/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description VizUI composition root. Owns the application outlet and wires
 * the router, shared state and application configuration.
 * @license Apache-2.0
 */

import Events from '../events/Events.js';

import Element from './element/Element.js';
import Component from './component/Component.js';
import Config from './Config.js';
import Router from './router/Router.js';
import Store from '../state/Store.js';

import PWA from '../pwa/client/PWA.js';
import Channel from '../pwa/shared/Channel.js';

import { COMPONENT } from '../support/symbols.js';
import { IsComponent } from '../support/Contracts.js';

export class App<
    State = unknown,
    PwaRequests extends object = Channel.Contracts,
    PwaEvents extends object = Channel.EventContracts
> extends Events<App.EventMap> {
    /** The outlet element the application mounts into. **/
    public readonly root: Element;

    /** The application configuration. **/
    public readonly config: Config;

    /** The router driving the application. **/
    public readonly router: Router;

    /** The shared store, when one was provided. **/
    public readonly store: Store<State> | null;

    /** The PWA integration. Disabled by default; never registered by `start()`. **/
    public readonly pwa: PWA<PwaRequests, PwaEvents>;

    /** The pending initialization promise, once started. **/
    protected vInit: Promise<void> | null = null;

    /**
     * Creates the application composition root.
     * @param options - The application options: root outlet, config, router, store and PWA.
     */
    public constructor(options: App.Options<State, PwaRequests, PwaEvents>) {
        super();
        this.root = App.resolveRoot(options.root);
        this.config = options.config instanceof Config
            ? options.config
            : new Config(options.config);
        this.router = options.router ?? new Router({
            base: this.config.base,
            outlet: this.root,
        });
        this.router.outlet = this.root;
        this.store = options.store ?? null;
        this.pwa = App.resolvePwa(options.pwa, this.config.base);
    }

    /** Whether the application has already been initialized. **/
    public get initialized(): boolean { return this.vInit !== null; }

    /** Initializes the router against the application's root outlet. **/
    public start(): Promise<void> {
        if (!this.vInit) {
            this.vInit = this.router.init().then(() => { this.emit('start'); });
        }
        return this.vInit;
    }

    /**
     * Appends auxiliary content into the application root without engaging the
     * router. The router owns the outlet and replaces the root content on the
     * next navigation; use this only for shell content mounted around routing.
     * @param content - The components, elements or HTMLElements to append.
     * @returns This app, for chaining.
     */
    public render(...content: Component.ValueType[]): this {
        for (const child of content) {
            if (typeof child !== 'object') this.root.append(child);
            else if (IsComponent(child)) this.root.append(child.root);
            else this.root.append(child);
        }
        return this;
    }

    /**
     * Builds the PWA integration from the application options.
     * @param source - An existing integration, raw options, or false to disable it.
     * @param base - The application base used by default.
     * @returns The integration instance.
     */
    protected static resolvePwa<R extends object, E extends object>(
        source: PWA<R, E> | PWA.Config | false | undefined,
        base: string
    ): PWA<R, E> {
        if (source instanceof PWA) return source;
        if (source === false) return new PWA<R, E>({ enabled: false, base });
        return new PWA<R, E>({ ...source, base: source?.base ?? base });
    }

    /**
     * Resolves the root outlet from the supported source kinds.
     * @param source - The element, component, HTMLElement or selector to resolve.
     * @returns The resolved root element.
     * @throws When a selector source does not match any element in the document.
     */
    protected static resolveRoot(source: App.RootSource): Element {
        if (source instanceof Element) return source;
        if (source instanceof Component) return source.root;
        if (typeof HTMLElement !== 'undefined' && source instanceof HTMLElement) return new Element(source);
        if (typeof source === 'string') {
            const root = Element.get(source);
            if (root) return root;
        }
        throw new Error('[App] The root element was not found.');
    }
}

export namespace App {
    export interface Options<
        State = unknown,
        PwaRequests extends object = Channel.Contracts,
        PwaEvents extends object = Channel.EventContracts
    > {
        /** The outlet the application mounts into. **/
        root: RootSource;

        /** The application configuration, or its raw options. **/
        config?: Config | Config.Options;

        /** A custom router, when the default one must be replaced. **/
        router?: Router;

        /** The shared store, when the application uses global state. **/
        store?: Store<State>;

        /** An existing PWA integration, raw options, or false to disable PWA. **/
        pwa?: PWA<PwaRequests, PwaEvents> | PWA.Config | false;
    }

    /** The supported kinds of root outlet sources. **/
    export type RootSource = Element | Component | HTMLElement | string;

    /** The events emitted by the application lifecycle. **/
    export type EventMap = {
        /** The router finished initializing against the root outlet. **/
        start: [];
    };
}

export default App;