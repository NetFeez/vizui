/**
 * @author NetFeez <netfeez.dev@gmail.com>.
 * @description Route that mounts a layout Component. Layout templates are automatically
 * suffixed with `/*` so the layout covers every nested child path (RouterRule-style).
 * Layouts are matched by the router through the layout chain; they are never dispatched
 * as rules, so `exec` is a defensive guard.
 * @license Apache-2.0
 */

import { RULE } from '../../../support/symbols.js';

import Pipeline from '../pipeline/Pipeline.js';
import History from '../navigator/History.js';

import type Element from '../../element/Element.js';
import type Guard from '../pipeline/Guard.js';

import Component from '../../component/Component.js';
import Layout from '../../component/Layout.js';

import Rule from './Rule.js';

export class LayoutRule extends Rule<LayoutRule.Content> {
    public [RULE.LAYOUT] = true;
    public readonly identifier = 'layout';

    /** The path prefixes excluded from this layout, relative to its template. **/
    protected vExcept: string[] = [];

    /**
     * Creates a layout route, suffixing the template with `/*` when missing.
     * @param template - The url template of the layout.
     * @param content - The layout component, or a factory producing it.
     * @param pipeline - The per-route pipeline.
     * @param options - The layout options, including its initial exclusions.
     */
    public constructor(
        template: string,
        content: LayoutRule.Content,
        pipeline: Pipeline = new Pipeline(),
        options: LayoutRule.Options = {},
    ) {
        template = template.endsWith('/*') ? template : template + '/*';
        super(template, content, pipeline);
        if (options.except) this.except(options.except);
    }

    /** The optional outlet of the layout: a selector, element or component. **/
    public get outletSelector(): string | Element | Component | undefined { return LayoutRule.outletOf(this.vContent); }

    /**
     * Appends path prefixes excluded from this layout. Patterns are relative to
     * the layout template and exclude the path together with its descendants.
     * @param patterns - Paths to exclude, alone or in arrays.
     * @returns This layout, for chaining.
     */
    public except(...patterns: (string | string[])[]): this {
        for (const pattern of patterns) this.vExcept.push(...(Array.isArray(pattern) ? pattern : [pattern]));
        return this;
    }

    /**
     * Tests whether the layout covers a path, honouring its exclusions.
     * @param path - The navigation path.
     * @returns Whether the path is covered by the layout.
     */
    public covers(path: string): boolean {
        if (!this.test(path)) return false;
        const normalized = History.normalize(path);
        const base = this.vTemplate.replace(/\/\*$/, '') || '/';
        return !this.vExcept.some((pattern) => {
            const suffix = pattern.replace(/^\/?\*$/, '').replace(/\/\*$/, '');
            const prefix = History.normalize(`${base}/${suffix}`);
            return normalized === prefix || normalized.startsWith(`${prefix}/`);
        });
    }

    /**
     * Resolves the layout component instance, instantiating lazy factories.
     * @returns The resolved layout component.
     * @throws When the content does not produce a Component.
     */
    public async resolve(): Promise<Component<any>> { return await LayoutRule.resolveContent(this.vContent, this.vTemplate); }

    /**
     * Guards against dispatching layouts as rules; layouts mount through the
     * router layout chain instead.
     * @throws Always, layouts are never executed as rules.
     */
    public override async exec(): Promise<Guard.Result | undefined> {
        throw new Error(`[LayoutRule] The layout for template "${this.vTemplate}" is mounted through the router layout chain, not executed as a rule.`);
    }

    /**
     * Resolves a layout source into a component instance, instantiating lazy factories.
     * @param content - The layout source to resolve.
     * @param template - The owning template, used in error reporting.
     * @returns The resolved layout component.
     * @throws When the content does not produce a Component.
     */
    public static async resolveContent(content: LayoutRule.Content, template: string = ''): Promise<Component<any>> {
        const source = content instanceof Layout ? content
            : typeof content === 'function' ? content() : content.component;
        const resolved = await (typeof source === 'function' ? source() : source);
        if (!(resolved instanceof Component)) throw new Error(`[LayoutRule] Invalid layout${template ? ` for template "${template}"` : ''}: expected a Component, got ${typeof resolved}.`);
        return resolved;
    }

    /**
     * Reads the nested outlet declared by a layout source, when it has one.
     * @param content - The layout source.
     * @returns The outlet selector, element or component, when declared.
     */
    public static outletOf(content: LayoutRule.Content): string | Element | Component | undefined {
        return content instanceof Layout || typeof content === 'function' ? undefined : content.outlet;
    }
}

export namespace LayoutRule {
    export type ComponentFactory = () => Component | Promise<Component>;
    export type LayoutFactory = () => Layout | Promise<Layout>;

    export type Content = Layout | Configuration | LayoutFactory | ComponentFactory;

    /** The options accepted when registering a layout route. **/
    export interface Options {
        /** Paths excluded from the layout, relative to its template. **/
        except?: string | string[];
    }

    /** The layout kinds a layout route accepts. **/
    export interface Configuration {
        /** The layout component, or a factory producing it. **/
        component: Component | LayoutFactory | ComponentFactory;

        /** The layout outlet: a selector to resolve inside the root, or a direct element or component. **/
        outlet?: string | Element | Component;
    }
}

export default LayoutRule;