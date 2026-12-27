import { SelectorType } from "css-what";
import { attributeRules } from "./attributes.js";
import { getElementParent } from "./helpers/querying.js";
import { compilePseudoSelector } from "./pseudo-selectors/index.js";
import type {
    CompiledQuery,
    CompileToken,
    InternalOptions,
    InternalSelector,
} from "./types.js";

function isObjectIdentity(value: unknown): value is object {
    return (
        (typeof value === "object" && value !== null) ||
        typeof value === "function"
    );
}

function isWeakMapKey(value: unknown): boolean {
    return (
        isObjectIdentity(value) ||
        // Registered symbols are rejected by WeakMap, unlike unique symbols.
        (typeof value === "symbol" && Symbol.keyFor(value) === undefined)
    );
}

/*
 * All available rules
 */

/**
 * Compile a single selector token.
 * @param next Matcher to run after this matcher succeeds.
 * @param selector Selector used to match elements.
 * @param options Options that control this operation.
 * @param context Context nodes used to scope selector matching.
 * @param compileToken Function used to compile nested selector tokens.
 * @param hasExpensiveSubselector Whether the selector contains expensive subselectors.
 * @param hasScope Whether the selector contains `:scope`.
 */
export function compileGeneralSelector<Node, ElementNode extends Node>(
    next: CompiledQuery<ElementNode>,
    selector: InternalSelector,
    options: InternalOptions<Node, ElementNode>,
    context: Node[] | undefined,
    compileToken: CompileToken<Node, ElementNode>,
    hasExpensiveSubselector: boolean,
    hasScope: boolean,
): CompiledQuery<ElementNode> {
    const { adapter, equals, cacheResults } = options;

    switch (selector.type) {
        case SelectorType.PseudoElement: {
            throw new Error("Pseudo-elements are not supported by css-select");
        }
        case SelectorType.ColumnCombinator: {
            throw new Error(
                "Column combinators are not yet supported by css-select",
            );
        }
        case SelectorType.Attribute: {
            if (selector.namespace != null) {
                throw new Error(
                    "Namespaced attributes are not yet supported by css-select",
                );
            }

            if (!options.xmlMode || options.lowerCaseAttributeNames) {
                selector.name = selector.name.toLowerCase();
            }
            return attributeRules[selector.action](next, selector, options);
        }
        case SelectorType.Pseudo: {
            return compilePseudoSelector(
                next,
                selector,
                options,
                context,
                compileToken,
            );
        }
        // Tags
        case SelectorType.Tag: {
            if (selector.namespace != null) {
                throw new Error(
                    "Namespaced tag names are not yet supported by css-select",
                );
            }

            let { name } = selector;

            if (!options.xmlMode || options.lowerCaseTags) {
                name = name.toLowerCase();
            }

            return function isTag(element: ElementNode): boolean {
                return adapter.getName(element) === name && next(element);
            };
        }

        // Traversal
        case SelectorType.Descendant: {
            if (
                !hasExpensiveSubselector ||
                cacheResults === false ||
                typeof WeakMap === "undefined"
            ) {
                return function isDescendant(element: ElementNode): boolean {
                    let current: ElementNode | null = element;

                    while ((current = getElementParent(current, adapter))) {
                        if (next(current)) {
                            return true;
                        }
                    }

                    return false;
                };
            }

            let resultCache = new WeakMap<
                // @ts-expect-error `ElementNode` is not extending object
                ElementNode,
                { matches: boolean }
            >();
            /*
             * In a `:has()` argument, `context[0]` is the element `:has()`
             * checks. Only selectors with `:scope`, which `:has()` adds to
             * its argument, depend on it.
             */
            const anchorContext = hasScope ? context : undefined;
            let cachedAnchor: WeakRef<object> | undefined;
            return function isCachedDescendant(element: ElementNode): boolean {
                if (anchorContext) {
                    const anchor = anchorContext[0];
                    if (!isObjectIdentity(anchor)) {
                        /*
                         * Primitive anchors cannot be held by WeakRef.
                         * Drop the cache so a later :has() anchor cannot reuse it.
                         */
                        cachedAnchor = undefined;
                        // @ts-expect-error `ElementNode` is not extending object
                        resultCache = new WeakMap();
                    } else if (anchor !== cachedAnchor?.deref()) {
                        cachedAnchor = new WeakRef(anchor);
                        // @ts-expect-error `ElementNode` is not extending object
                        resultCache = new WeakMap();
                    }
                }

                let current: ElementNode | null = element;
                let result: { matches: boolean } | undefined;
                /*
                 * Entries written by this walk share `result`, which stays
                 * `false` until the walk finishes. If the walk throws, they
                 * are incomplete and must not be reused by a later call.
                 */
                const written: [typeof resultCache, ElementNode][] = [];

                try {
                    while ((current = getElementParent(current, adapter))) {
                        /*
                         * Numbers, strings and other primitives are valid adapter nodes,
                         * but they cannot be WeakMap keys.
                         */
                        if (!isWeakMapKey(current)) {
                            if (next(current)) {
                                if (result) {
                                    result.matches = true;
                                }
                                return true;
                            }
                            continue;
                        }

                        const cached = resultCache.get(current);

                        if (cached === undefined) {
                            result ??= { matches: false };
                            result.matches = next(current);
                            resultCache.set(current, result);
                            written.push([resultCache, current]);
                            if (result.matches) {
                                return true;
                            }
                        } else {
                            if (result) {
                                result.matches = cached.matches;
                            }
                            return cached.matches;
                        }
                    }

                    return false;
                } catch (error) {
                    for (const [cache, node] of written) {
                        if (result && cache.get(node) === result) {
                            cache.delete(node);
                        }
                    }
                    throw error;
                }
            };
        }
        case "_flexibleDescendant": {
            // Include element itself, only used while querying an array
            return function isFlexibleDescendant(
                element: ElementNode,
            ): boolean {
                let current: ElementNode | null = element;

                do {
                    if (next(current)) {
                        return true;
                    }
                    current = getElementParent(current, adapter);
                } while (current);

                return false;
            };
        }
        case SelectorType.Parent: {
            return function isParent(element: ElementNode): boolean {
                return adapter
                    .getChildren(element)
                    .some((element) => adapter.isTag(element) && next(element));
            };
        }
        case SelectorType.Child: {
            return function isChild(element: ElementNode): boolean {
                const parent = getElementParent(element, adapter);
                return parent !== null && next(parent);
            };
        }
        case SelectorType.Sibling: {
            return function isSibling(element: ElementNode): boolean {
                const siblings = adapter.getSiblings(element);

                for (const currentSibling of siblings) {
                    if (equals(element, currentSibling)) {
                        break;
                    }
                    if (adapter.isTag(currentSibling) && next(currentSibling)) {
                        return true;
                    }
                }

                return false;
            };
        }
        case SelectorType.Adjacent: {
            if (adapter.prevElementSibling) {
                return function isAdjacent(element: ElementNode): boolean {
                    // biome-ignore lint/style/noNonNullAssertion: checked by if statement
                    const previous = adapter.prevElementSibling!(element);
                    return previous != null && next(previous);
                };
            }

            return function isAdjacent(element: ElementNode): boolean {
                const siblings = adapter.getSiblings(element);
                let lastElement: ElementNode | undefined;

                for (const currentSibling of siblings) {
                    if (equals(element, currentSibling)) {
                        break;
                    }
                    if (adapter.isTag(currentSibling)) {
                        lastElement = currentSibling;
                    }
                }

                return !!lastElement && next(lastElement);
            };
        }
        case SelectorType.Universal: {
            if (selector.namespace != null && selector.namespace !== "*") {
                throw new Error(
                    "Namespaced universal selectors are not yet supported by css-select",
                );
            }

            return next;
        }
    }
}
