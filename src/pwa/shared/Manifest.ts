/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Pure manifest normalization shared by the app and the build tool.
 * @license Apache-2.0
 */

import Config from '../../core/Config.js';

import PwaError from './PwaError.js';

/** Typed subset of the Web App Manifest used by VizUI. **/
export namespace Manifest {
    /** Web app manifest fields understood by VizUI. **/
    export interface Manifest {
        name: string;
        short_name: string;
        description?: string;
        lang?: string;
        start_url?: string;
        scope?: string;
        display?: 'standalone' | 'fullscreen' | 'minimal-ui' | 'browser';
        theme_color?: string;
        background_color?: string;
        icons?: Icon[];
    }

    /** Manifest options including the optional deployment base. **/
    export type Options = Manifest & { base?: string };

    /** A manifest icon entry. **/
    export interface Icon {
        src: string;
        sizes: string;
        type: string;
        purpose?: 'any' | 'maskable' | 'any maskable';
    }

    /**
     * Normalizes manifest metadata and resolves relative URLs against `base`.
     * @param options - Raw manifest fields, optionally including `base`.
     * @returns A new normalized manifest.
     * @throws `PwaError` when required fields are missing.
     */
    export function normalize(options: Options): Manifest {
        if (!options.name || !options.short_name) throw new PwaError(PwaError.Code.CAPABILITY, 'A PWA manifest requires name and short_name.');
        const base = Config.normalizeBase(options.base);
        const { base: _base, ...manifest } = options;
        return {
            ...manifest,
            start_url: resolve(base, options.start_url ?? '/', true),
            scope: resolve(base, options.scope ?? '/', true),
            ... options.icons
                ? { icons: options.icons.map((icon) => ({ ...icon, src: resolve(base, icon.src, false) })) }
                : {},
        };
    }

    /**
     * Resolves a path against the deployment base, avoiding double prefixes.
     * @param base - The normalized base.
     * @param path - An absolute URL or a path relative to the base.
     * @param trailing - Whether the result must end with a slash.
     * @returns The resolved URL.
     */
    export function resolve(base: string, path: string, trailing: boolean): string {
        if (/^https?:\/\//i.test(path)) return path;
        const absolute = path.startsWith('/') ? path : `/${path}`;
        const inside = !base || absolute === base || absolute.startsWith(`${base}/`);
        let resolved = inside ? absolute || '/' : `${base}${absolute}`;
        if (trailing && !resolved.endsWith('/')) resolved += '/';
        return resolved;
    }
}

export default Manifest;
