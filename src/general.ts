import { SelectorType } from "css-what";

import { attributeRules } from "./attributes.js";
import { getElementParent } from "./helpers/querying.js";
import { compilePseudoSelector } from "./pseudo-selectors/index.js";
import { HAS_ANCHOR, scopeCounter } from "./pseudo-selectors/subselects.js";
import type {
    CompiledQuery,
    InternalOptions,
    InternalSelector,
} from "./types.js";

/*
 * All available rules
 */

/**
 * Refers to a node without keeping it alive. One that isn't an object never
 * equals its reference, so it starts a new cache on each call.
 * @param node - Node to refer to.
 */
function weakReference(node: unknown): WeakRef<object> | undefined {
    return node === undefined ? undefined : new WeakRef(new Object(node));
}

/**
 * Compile a single selector token.
 * @param next - Matcher to run after this matcher succeeds.
 * @param selector - Selector used to match elements.
 * @param options - Options that control this operation.
 * @param context - Context nodes used to scope selector matching.
 * @param hasExpensiveSubselector - Whether the selector contains expensive subselectors.
 * @param hasScope - Whether the selector so far depends on the query's scope.
 * @param anchor - Holder of the element `:has()` checks, if the selector can depend on it.
 */
export function compileGeneralSelector<Node, ElementNode extends Node>(
    next: CompiledQuery<ElementNode>,
    selector: InternalSelector,
    options: InternalOptions<Node, ElementNode>,
    context: Node[] | undefined,
    hasExpensiveSubselector: boolean,
    hasScope: boolean,
    anchor: Node[] | undefined,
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

            let attribute = selector;

            if (options.lowerCaseAttributeNames ?? !options.xmlMode) {
                const lowerName = selector.name.toLowerCase();
                if (lowerName !== selector.name) {
                    attribute = { ...selector, name: lowerName };
                }
            }

            return attributeRules[attribute.action](next, attribute, options);
        }
        case SelectorType.Pseudo: {
            // The element `:has()` checks, also when the user defines `:scope`.
            if (selector === HAS_ANCHOR && anchor) {
                return (element) => equals(anchor[0], element) && next(element);
            }
            if (selector.name === "scope") {
                scopeCounter.count++;
            }
            return compilePseudoSelector(next, selector, options, context);
        }
        // Tags
        case SelectorType.Tag: {
            if (selector.namespace != null) {
                throw new Error(
                    "Namespaced tag names are not yet supported by css-select",
                );
            }

            let { name } = selector;

            if (options.lowerCaseTags ?? !options.xmlMode) {
                name = name.toLowerCase();
            }

            return function isTag(element: ElementNode): boolean {
                return adapter.getName(element) === name && next(element);
            };
        }

        // Traversal
        case SelectorType.Descendant: {
            if (!hasExpensiveSubselector || cacheResults === false) {
                return function isDescendant(element: ElementNode): boolean {
                    let current: ElementNode | null = element;

                    while (
                        (current = getElementParent(current, adapter)) !== null
                    ) {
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
                { matches?: boolean }
            >();
            // Results depend on the `:has()` anchor and on the query's scope.
            const scope = hasScope ? context : undefined;
            let cachedAnchor: WeakRef<object> | undefined;
            let cachedScope: WeakRef<object> | undefined;
            let cachedLength: number | undefined;
            return function isCachedDescendant(element: ElementNode): boolean {
                const anchorNode = anchor?.[0];
                const scopeNode = scope?.[0];
                if (
                    // A reference whose node was collected isn't an empty holder.
                    (anchor &&
                        anchorNode !==
                            (cachedAnchor?.deref() ?? cachedAnchor)) ||
                    (scope &&
                        (scopeNode !== (cachedScope?.deref() ?? cachedScope) ||
                            // `selectAll` drops nested roots from the array it is given.
                            scope.length !== cachedLength))
                ) {
                    cachedAnchor = weakReference(anchorNode);
                    cachedScope = weakReference(scopeNode);
                    cachedLength = scope?.length;
                    // @ts-expect-error `ElementNode` is not extending object
                    resultCache = new WeakMap();
                }
                // `next` may run this matcher for another anchor, which replaces `resultCache`.
                const cache = resultCache;

                let current: ElementNode | null = element;
                // Has no answer until the walk ends, so a nested call doesn't read one.
                let result: { matches?: boolean } | undefined;

                while (
                    (current = getElementParent(current, adapter)) !== null
                ) {
                    const cached = cache.get(current)?.matches;

                    if (cached === undefined) {
                        result ??= {};
                        // A `WeakMap` can't hold primitive nodes.
                        if (Object(current) === current) {
                            cache.set(current, result);
                        }
                        if (next(current)) {
                            result.matches = true;
                            return true;
                        }
                    } else {
                        if (result) {
                            result.matches = cached;
                        }
                        return cached;
                    }
                }

                if (result) {
                    result.matches = false;
                }
                return false;
            };
        }
        case "_flexibleDescendant": {
            // Include element itself, only used while querying an array
            const { hasAnchor, pseudos } = options;
            // `:scope` also matches the root element of a Document in the array,
            // which isn't inside itself. An element in the array still counts.
            const mustBeListed =
                !hasAnchor &&
                !!context?.length &&
                !(pseudos && Object.hasOwn(pseudos, "scope"));

            return function isFlexibleDescendant(
                element: ElementNode,
            ): boolean {
                if (
                    (!mustBeListed ||
                        (adapter.equals
                            ? context.some((node) => equals(node, element))
                            : context.includes(element))) &&
                    next(element)
                ) {
                    return true;
                }

                let current: ElementNode | null = element;
                while ((current = getElementParent(current, adapter))) {
                    if (next(current)) return true;
                }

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
                    // oxlint-disable-next-line typescript/no-non-null-assertion -- Checked by the `if` statement.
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
