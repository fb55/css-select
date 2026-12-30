import type { InternalOptions } from "../types.js";

/**
 * Create a copy of options, omitting `context` and `rootFunc`.
 *
 * This is used when compiling nested selectors (e.g. inside `:is`, `:not`,
 * `:nth-child(… of S)`) so that the parent compilation state doesn't leak.
 * Nested selectors are absolute unless `relativeSubselectors` is enabled.
 * @param options - The parent compilation options.
 */
export function copyOptions<Node, ElementNode extends Node>(
    options: InternalOptions<Node, ElementNode>,
): InternalOptions<Node, ElementNode> {
    // Omit context and rootFunc so parent compilation state doesn't leak.
    const { context: _, rootFunc: __, ...copied } = options;
    if (!options.relativeSubselectors) copied.relativeSelector = false;
    return copied;
}

/**
 * Create the options for the selector of a built-in alias. It stands for one
 * pseudo-class, so it is kept absolute. A string in `options.pseudos` gets
 * the caller's options, even in one.
 * @param options - The options of the selector that uses the alias.
 */
export function getAliasOptions<Node, ElementNode extends Node>(
    options: InternalOptions<Node, ElementNode>,
): InternalOptions<Node, ElementNode> {
    return {
        ...options,
        relativeSubselectors: false,
        callerOptions: options.callerOptions ?? copyOptions(options),
    };
}
