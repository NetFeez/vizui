# Vizui

A small TypeScript UI framework that mounts JSX and plain TypeScript directly into the **real DOM**. There is no virtual DOM, no reconciler and no hidden runtime state: the element you declare is the node you inspect.

Vizui provides a few primitives that work together — `App`, `Router`, `Element`, `Store`, `Component`, `HttpClient` and an explicit, optional PWA layer — and then steps aside so your architecture remains in charge.

> [!IMPORTANT]
> Vizui is in active development and is **not published to npm yet**. Build it from source and map `vizui` to `dist/` with a bundler alias or an import map.

[![License](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)
[![TypeScript](https://img.shields.io/badge/built%20with-TypeScript-blue?style=flat-square)](https://www.typescriptlang.org/)

## Features

- **Real DOM** — JSX compiles to the same `Element` API you can call imperatively.
- **Typed reactive stores** — `Store<T>`, derived `select`, `bind`, weak subscriptions and ownership.
- **Explicit components** — `Component`, `Layout` and `View` with `willMount`, `onMount` and `onUnmount`.
- **Routing** — path or hash mode, layouts, guards, sub-routers and typed route params.
- **Fluent HTTP** — `HttpClient` and `Request` over `fetch`, plus `Response`, `NetworkError` and `Socket`.
- **First-class events** — `on`/`once`/`off` on `App`, `Router`, `Component`, `Socket` and the PWA facade.
- **Optional PWA** — explicit registration, correlated `request`, one-way `event`, cache strategies and push.
- **No runtime npm dependencies** — build-time dependencies are resolved with [depflow](https://github.com/NetFeez/depflow).

## Table of Contents

- [Requirements](#requirements)
- [Quick Start](#quick-start)
- [Using JSX](#using-jsx)
- [Core Concepts](#core-concepts)
  - [App](#app)
  - [Router](#router)
  - [Elements and DOM events](#elements-and-dom-events)
  - [Stores](#stores)
  - [Components, layouts and views](#components-layouts-and-views)
  - [HTTP and sockets](#http-and-sockets)
  - [Events](#events)
- [PWA and Service Worker](#pwa-and-service-worker)
- [Architecture](#architecture)
- [Development](#development)
- [Need help?](#need-help)
- [License](#license)

---

## Requirements

- A browser with **ES modules** support.
- TypeScript for the typed API; JSX is optional.
- Node.js with npm to build the repository from source.

Vizui has no runtime npm dependencies. The event primitives under `src/events` are supplied by depflow during development.

## Quick Start

### Build from source

```console
npm run deps
npm run build
```

`npm run deps` installs the dev dependencies and runs `dep install`. `npm run build` cleans `dist/` and compiles `src/` with `tsc`. Use `npm run dev` for watch mode.

### Map the package

Vizui does not declare an `exports` map yet. Map the root entry explicitly, for example with an import map:

```html
<script type="importmap">
{
  "imports": {
    "vizui": "/node_modules/vizui/dist/index.js",
    "vizui/jsx-runtime": "/node_modules/vizui/dist/jsx-runtime.js"
  }
}
</script>
```

### Minimal application

```ts
import Vizui, { Element, Router, Store, view } from 'vizui';

const count = Store.create(0);

const home = view({
    root: Element.new('div')
        .append(Element.new('h1', { text: 'Hello Vizui' }))
        .append(Element.new('span').append(count))
        .append(Element.new('button', {
            text: 'Increment',
            events: { click: () => count.smartSet((value) => value + 1) }
        }))
});

const app = new Vizui({
    root: '#app',
    router: new Router({ mode: 'hash' })
});

app.router.show('/', home);

await app.start();
```

`Vizui` is the default export and is the `App` class. It is not a singleton: create one instance per application.

---

## Using JSX

JSX is sugar over the same runtime. Configure the automatic runtime and map `vizui/jsx-runtime` in your project:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "vizui",
    "paths": {
      "vizui": ["./node_modules/vizui/dist/index.d.ts"],
      "vizui/jsx-runtime": ["./node_modules/vizui/dist/jsx-runtime.d.ts"]
    }
  }
}
```

```tsx
import Vizui, { Router, Store, view } from 'vizui';

const count = Store.create(0);

const home = view({
    root: (
        <div>
            <span>{count}</span>
            <button type="button" on:click={() => count.smartSet((value) => value + 1)}>
                Increment
            </button>
        </div>
    )
});

const app = new Vizui({ root: '#app', router: new Router({ mode: 'hash' }) });
app.router.show('/', home);
await app.start();
```

`<span>{count}</span>` binds a `Store` as a reactive child, and `on:click` calls `Element.on`. `style` accepts a string or a partial `CSSStyleDeclaration`. You can mix JSX and imperative code in the same component.

---

## Core Concepts

### App

`App` is the composition root. It owns the outlet, config, router, optional store and PWA facade.

```ts
import Vizui, { Config, Router, Store } from 'vizui';

const app = new Vizui({
    root: '#app',                         // Element | Component | HTMLElement | selector
    config: new Config({ base: '/app' }),
    router: new Router({ mode: 'hash' }),
    store: Store.create({ user: null }),
    pwa: false                            // disables the integration completely
});

app.on('start', () => console.log('ready'));
await app.start();
```

`app.start()` initializes the router once and emits `start`. It never registers a Service Worker, requests a permission or reloads the page. `app.render(...content)` appends auxiliary content outside the router outlet.

### Router

Routes are registered with templates. `$name` captures a parameter and `*` matches the remaining path.

```ts
import Vizui, { Element, Router, layout, view } from 'vizui';

const router = new Router({ mode: 'hash', base: '/app' });
const app = new Vizui({ root: '#app', router });

app.router.layout('/', layout(({ outlet }) => ({
    root: Element.new('div')
        .append(Element.new('nav', { text: 'Navigation' }))
        .append(outlet)
})));

app.router.show('/', view({
    root: Element.new('div', { text: 'Home' })
}));

app.router.show('/users/$id', view({
    root: Element.new('div'),
    load() { console.log(app.router.params.id); }
}));

app.router.notFound(view({
    root: Element.new('div', { text: 'Not found' })
}));

router.on('change', (entry) => {
    if (entry) console.log(entry.path, entry.query);
});
await app.start();
```

Key methods: `show`, `layout`, `router`, `action`, `multiple`, `notFound`, `use`, `navigate`, `replace`, `back`, `forward` and `init`. Router events are `navigate`, `change`, `404`, `abort` and `error`.

### Elements and DOM events

`Element.new(tag, options)` accepts `text`, `html`, `attributes`, `events` and `childList`. `append` accepts nodes, strings, numbers and stores.

```ts
import { Element } from 'vizui';

const input = Element.new('input', {
    attributes: { type: 'text', placeholder: 'Your name' }
});

const button = Element.new('button', { text: 'Send' })
    .on('click', () => console.log(input.root.value));

const form = Element.new('form').append(input, button);
form.observer.on('remove', () => console.log('form removed'));
```

`on`, `once`, `off` and `offOnce` return the element so calls can be chained. They wrap native `addEventListener` and accept capture options. `Element.get(selector)` and `Element.getAll(selector)` query from the wrapper or the document.

### Stores

A `Store` is a typed, observable value. Destroyed stores throw instead of silently updating.

```ts
import { Store } from 'vizui';

const count = Store.create(0);
const doubled = count.select((value) => value * 2);

const unsubscribe = count.subscribe((value) => console.log(value));
count.set(2);
count.smartSet((value) => value + 1);

unsubscribe();
doubled.destroy();
```

Other members: `state`, `subscribeWeak`, `bind`, `deepUpdate` and `destroy`. A store appended to a node is rendered and updated automatically; a `Store<string | null>` can be bound to an attribute with `setAttribute` or JSX.

### Components, layouts and views

Use classes when you want explicit state and lifecycle, or the `view()` and `layout()` helpers when you do not.

```tsx
import { Component, Element, Store, CSS } from 'vizui';

CSS.load('./Counter.css', import.meta);

export class Counter extends Component<'div'> {
    private readonly vCount = Store.create(0);

    public root = (
        <div>
            <span>{this.vCount}</span>
            <button type="button" on:click={() => this.vCount.smartSet((n) => n + 1)}>+1</button>
        </div>
    );

    public onMount(): void { console.log('mounted'); }
    public onUnmount(): void { console.log('unmounted'); }
}
```

`Component` exposes `appendTo`, `replaceWith`, `remove`, `destroy` and its `root`. `Layout` adds an `outlet`; `View` adds optional `load(entry)` and `render(data)`. Router factories may return either classes or helper-built instances.

### HTTP and sockets

```ts
import { HttpClient, NetworkError } from 'vizui';

const http = new HttpClient('https://api.example.com', { timeout: 8000 });

try {
    const user = await http.getJson<{ id: string }>('/users/1');
    const response = await http
        .get('/search')
        .search('q', 'vizui')
        .header('Accept', 'text/plain')
        .send();

    if (!response.ok) throw await response.toError();
    console.log(user, await response.text());
} catch (error) {
    if (error instanceof NetworkError && error.isTimeout) console.warn('timed out');
    else throw error;
}
```

`HttpClient` also has `post`, `put`, `patch`, `delete`, `head`, `options` and the `Json` variants. `Socket` connects on construction and emits `open`, `close`, `message`, `message:text`, `message:binary` and `error`.

### Events

`Events` provides `on`, `once`, `off`, `offOnce`, `offAll`, `offAllOnce` and `eventCount`. `emit` is protected on `Events`; `EventsEmitter` exposes it publicly when you need a bus.

```ts
import { EventsEmitter } from 'vizui';

const bus = new EventsEmitter<{ ready: [] }>();
bus.on('ready', () => console.log('ready'));
bus.emit('ready');
```

---

## PWA and Service Worker

PWA support is explicit. Importing Vizui or calling `app.start()` never registers a worker, asks for notification permission or reloads the page.

### Application side

```ts
import Vizui, { PWA } from 'vizui';

const app = new Vizui({
    root: '#app',
    pwa: {
        manifest: PWA.manifest({
            name: 'VizUI Notes',
            short_name: 'Notes',
            start_url: '/',
            scope: '/',
            display: 'standalone'
        }),
        worker: PWA.worker({ url: '/sw.js', scope: '/' }),
        update: PWA.update({ skipWaiting: false })
    }
});

await app.start();

if (app.pwa.capable) await app.pwa.start();
```

`PWA.worker()` defaults to `type: 'module'`. Set `pwa: false` to disable the integration entirely: no listeners, no permission requests and no transport. `app.pwa.status` reports `disabled`, `idle`, `installing`, `waiting`, `active`, `unsupported` or `error`. `app.pwa.stop()` removes listeners installed by `start()`; use `app.pwa.unregister()` to remove the registration.

### Updates

`check()` waits for an installed worker. `apply()` activates a waiting worker and does **not** reload the page.

```ts
const update = await app.pwa.update.check();

if (update) {
    app.pwa.update.notify('New version available', 'Update', () => {
        void app.pwa.update.apply();
    });
}
```

Listen to `controller-change` if your application wants to reload or refresh data after activation.

### Typed request and event contracts

`request` is two-way and correlated; `event` is one-way. They are different APIs. Plain interfaces are valid contracts, and passing a typed `PWA` instance to `new Vizui(...)` preserves those types in `app.pwa`.

```ts
import Vizui, { PWA } from 'vizui';

interface PwaRequests {
    'cache-files': {
        request: { files: string[] };
        response: { success: boolean; cached?: number };
    };
}

interface PwaEvents {
    'update-available': { version: string };
}

const pwa = new PWA<PwaRequests, PwaEvents>({
    worker: PWA.worker(),
    manifest: PWA.manifest({ name: 'VizUI', short_name: 'VizUI' })
});
const app = new Vizui({ root: '#app', pwa });

const result = await app.pwa.request.send('cache-files', {
    files: ['/index.html']
});

app.pwa.event.on('update-available', ({ data }) => console.log(data.version));
```

The shared wire format is exported as `Protocol`. Its nested types are `Protocol.Message.Request`, `Message.Response`, `Message.Response.Ok`, `Message.Response.Error` and `Message.Event`.

### Service Worker side

Create your own `src/sw.ts`. `Strategy` is a set of plain functions; custom strategies implement `Strategy.Handler` directly.

```ts
import ServiceWorker, { Strategy } from 'vizui/dist/pwa/service-worker/index.js';

interface WorkerRequests {
    'cache-files': {
        request: { files: string[] };
        response: { success: boolean; cached: number };
    };
}

interface WorkerEvents {
    'client-ready': { version: string };
}

const sw = new ServiceWorker<WorkerRequests, WorkerEvents>({
    cache: { name: 'vizui-notes', version: '1.0.0' },
    precache: ['/', '/index.html', '/styles.css'],
    navigationFallback: '/index.html'
});

sw.router('/assets/*', Strategy.cacheFirst);
sw.router('/api/*', Strategy.networkFirst, { timeout: 3000, maxAge: 60 });
sw.router('/images/*', Strategy.staleWhileRevalidate);

sw.request.handle('cache-files', async ({ data }) => {
    await sw.cache.addAll(data.files);
    return { success: true, cached: data.files.length };
});

sw.event.on('client-ready', ({ data }) => console.log(data.version));

sw.event.on('push', (event) => {
    event.waitUntil(sw.notifications.show('VizUI Notes', {
        body: 'You have a new notification.'
    }));
});

sw.start();
```

`sw.cache` is a versioned facade with `add`, `addAll`, `match`, `delete`, `keys`, `put` and `cleanup`. Cleanup only removes caches named `<name>@<other-version>` for the same application name.

### Push and notifications

Push is opt-in. `app.pwa.push.subscribe(options)` is the only place that requests notification permission. Vizui does not provide a push server.

```ts
if (app.pwa.features.push) {
    const subscription = await app.pwa.push.subscribe({
        userVisibleOnly: true,
        applicationServerKey: serverVapidKey
    });
    // Send `subscription` to your own backend.
}

await app.pwa.push.unsubscribe();
```

### Browser limitations

Service Workers, Push and notifications require HTTPS or `localhost`. A newly installed worker does not control the page until activation and, in some browsers, a reload. Capability flags report API availability, not user consent. Verify real behavior in a browser; the Node suite uses mocks.

Vizui does not ship a default manifest, worker source or PWA config. Add them to your application.

---

## Architecture

Vizui does not impose a folder layout, but the recommended one keeps responsibilities separated:

```text
src/
  app.ts              composition root: App, Router and services
  renderer.ts         which route mounts which view
  pages/              views
  components.smart/   components with state and domain
  components/         stateless JSX functions
  state/              stores and connected state
  services/           explicit services injected from the composition root
  sw.ts               optional Service Worker entry
```

Services are instantiated at the composition root and injected where needed. There are no hidden singletons or service locators. The goal is that the origin of every change can be followed in the code: a route to a view, a store to an attribute, a message to a handler.

## Development

```console
npm run deps     # npm install + dep install
npm run dev      # tsc --watch
npm run build    # clean + tsc into dist/
npm run clean    # remove dist/
```

Compiled output is emitted to `dist/`. Public entry points are `vizui`, `vizui/jsx-runtime` and `vizui/dist/pwa/service-worker/index.js`. Map them explicitly until an `exports` map and npm distribution are added.

## Need help?

You can write to me on:

- [Email](mailto:netfeez.dev@gmail.com?subject=Vizui%20help)
- [GitHub](https://github.com/NetFeez)

## License

Apache-2.0. NetFeez &lt;netfeez.dev@gmail.com&gt;.
