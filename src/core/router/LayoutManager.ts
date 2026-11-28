/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Maintains the active layout chain for a router and synchronizes
 * it with the matched navigation path.
 * @license Apache-2.0
 */

import Element from '../element/Element.js';
import Component from '../component/Component.js';

import type { Renderer } from './Renderer.js';
import type ShowRule from './rule/ShowRule.js';
import LayoutRule from './rule/LayoutRule.js';

export class LayoutManager {
    /** The layouts registered, in mount order. **/
    protected vLayouts: LayoutRule[] = [];

    /** The mounted layouts and their render state, outermost first. **/
    protected vChain: LayoutManager.MountedLayout[] = [];

    /** The registered layouts, sorted by template length. **/
    public get layouts(): LayoutRule[] { return [...this.vLayouts]; }

    /**
     * Registers a layout, keeping the collection sorted by template length.
     * @param route - The layout rule to register.
     */
    public register(route: LayoutRule): void {
        this.vLayouts.push(route);
        this.vLayouts.sort((a, b) => a.template.length - b.template.length);
    }

    /**
     * Matches the layouts whose template covers a path.
     * @param path - The navigation path.
     * @returns The matching layouts, outermost first.
     */
    public match(path: string): LayoutRule[] {
        return path ? this.vLayouts.filter((layout) => layout.covers(path)) : [];
    }

    /**
     * Aligns the active layout chain with the navigation path and returns the
     * innermost outlet, tearing down layouts that no longer match and mounting
     * the new suffix of the chain.
     * @param path - The navigation path.
     * @param anchor - The element to mount into when no layout is active.
     * @param renderer - The renderer used to mount and unmount layouts.
     * @param fallback - The outlet used when a torn-down level has no parent.
     * @param override - The chain declared by the matched rule, when present.
     * @returns The outlet the matched view must mount into.
     */
    public async sync(
        path: string,
        anchor: Element,
        renderer: Renderer,
        fallback: Element,
        override?: ShowRule.LayoutSpec | null,
    ): Promise<Element> {
        const chain = this.chainFor(path, override);
        if (chain.length === 0 && this.vChain.length === 0) return anchor;

        const common = this.commonDepth(this.vChain, chain);
        for (let index = this.vChain.length - 1; index >= common; index--) {
            this.teardown(index, renderer, fallback);
        }
        this.vChain = this.vChain.slice(0, common);

        let target = anchor;
        if (common > 0) {
            const mounted = this.vChain[common - 1];
            target = renderer.layout(mounted.component, mounted.outlet, mounted.outletSelector);
        }
        for (let index = common; index < chain.length; index++) {
            const layout = chain[index];
            const component = await LayoutRule.resolveContent(layout.content);
            const parent = target;
            this.vChain.push({ key: layout.key, outletSelector: layout.outletSelector, component, outlet: parent });
            target = renderer.layout(component, parent, layout.outletSelector);
        }
        return target;
    }

    /**
     * Resolves the chain required by a navigation: the rule declaration when
     * present, otherwise the layouts matching the path.
     * @param path - The navigation path.
     * @param override - The chain declared by the matched rule, when present.
     * @returns The chain levels, outermost first.
     */
    protected chainFor(path: string, override?: ShowRule.LayoutSpec | null): LayoutManager.Chain[] {
        if (override) return override.map((content) => ({
            key: content,
            content,
            outletSelector: LayoutRule.outletOf(content),
        }));
        return this.match(path).map((route) => ({
            key: route,
            content: route.content,
            outletSelector: route.outletSelector,
        }));
    }

    /**
     * Removes a layout level from the chain and unmounts its outlet content.
     * @param index - The chain index to tear down.
     * @param renderer - The renderer used to unmount the level.
     * @param fallback - The outlet used when the level has no parent.
     */
    protected teardown(index: number, renderer: Renderer, fallback: Element): void {
        const mounted = this.vChain[index];
        this.vChain.splice(index, 1);
        renderer.unmount(mounted?.outlet ?? fallback);
    }

    /**
     * Measures how many leading levels two chains share.
     * @param previous - The currently mounted chain.
     * @param next - The chain required by the navigation.
     * @returns The number of shared leading levels.
     */
    protected commonDepth(previous: LayoutManager.MountedLayout[], next: LayoutManager.Chain[]): number {
        let depth = 0;
        while (depth < previous.length && depth < next.length && previous[depth].key === next[depth].key) depth++;
        return depth;
    }
}

export namespace LayoutManager {
    /** A chain level required by a navigation. **/
    export interface Chain {
        /** The stable identity used to preserve a mounted level across navigations. **/
        key: LayoutRule | LayoutRule.Content;
        /** The layout source to resolve when the level is mounted. **/
        content: LayoutRule.Content;
        /** The nested outlet declared by the layout, when present. **/
        outletSelector?: string | Element | Component;
    }

    export interface MountedLayout {
        key: LayoutRule | LayoutRule.Content;
        outletSelector?: string | Element | Component;
        component: Component<any>;
        outlet: Element;
    }
}

export default LayoutManager;