import { SelectorType } from "css-what";

import { type AttributeOptions, attributeRules } from "./attributes.js";
import { getElementParent } from "./helpers/querying.js";
import { compilePseudoSelector } from "./pseudo-selectors/index.js";
import type {
    CompiledQuery,
    InternalOptions,
    InternalSelector,
} from "./types.js";

/**
 * Look for an attribute in lowercase, then as the selector writes it.
 * HTML names are lowercase, SVG and MathML names such as `viewBox` are not.
 * @param options - Options with the adapter to read the attributes with.
 * @param originalName - Attribute name as written in the selector.
 */
function withOriginalName<Node, ElementNode extends Node>(
    options: InternalOptions<Node, ElementNode>,
    originalName: string,
): AttributeOptions<Node, ElementNode> {
    const { adapter, quirksMode } = options;

    return {
        quirksMode,
        adapter: {
            getAttributeValue: (element, lowerName) =>
                adapter.getAttributeValue(element, lowerName) ??
                adapter.getAttributeValue(element, originalName),
            hasAttrib: (element, lowerName) =>
                adapter.hasAttrib(element, lowerName) ||
                adapter.hasAttrib(element, originalName),
        },
    };
}

/*
 * All available rules
 */

/**
 * Compile a single selector token.
 * @param next - Matcher to run after this matcher succeeds.
 * @param selector - Selector used to match elements.
 * @param options - Options that control this operation.
 * @param context - Context nodes used to scope selector matching.
 * @param hasExpensiveSubselector - Whether the selector contains expensive subselectors.
 * @param hasScope - Whether the selector contains `:scope`.
 */
export function compileGeneralSelector<Node, ElementNode extends Node>(
    next: CompiledQuery<ElementNode>,
    selector: InternalSelector,
    options: InternalOptions<Node, ElementNode>,
    context: Node[] | undefined,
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

            let attribute = selector;
            let ruleOptions: AttributeOptions<Node, ElementNode> = options;

            if (options.lowerCaseAttributeNames ?? !options.xmlMode) {
                const lowerName = selector.name.toLowerCase();
                if (lowerName !== selector.name) {
                    attribute = { ...selector, name: lowerName };
                    if (!options.xmlMode) {
                        ruleOptions = withOriginalName(options, selector.name);
                    }
                }
            }

            return attributeRules[attribute.action](
                next,
                attribute,
                ruleOptions,
            );
        }
        case SelectorType.Pseudo: {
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
            const originalName = name;

            if (options.lowerCaseTags ?? !options.xmlMode) {
                name = name.toLowerCase();
            }

            if (name !== originalName && !options.xmlMode) {
                // HTML names are lowercase, SVG names such as `clipPath` are not.
                return function isTagInEitherCase(
                    element: ElementNode,
                ): boolean {
                    const elementName = adapter.getName(element);
                    return (
                        (elementName === name ||
                            elementName === originalName) &&
                        next(element)
                    );
                };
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
                if (
                    anchorContext &&
                    anchorContext[0] !== cachedAnchor?.deref()
                ) {
                    // @ts-expect-error `Node` is not extending object
                    cachedAnchor = new WeakRef(anchorContext[0]);
                    // @ts-expect-error `ElementNode` is not extending object
                    resultCache = new WeakMap();
                }

                let current: ElementNode | null = element;
                let result: { matches: boolean } | undefined;

                while ((current = getElementParent(current, adapter))) {
                    const cached = resultCache.get(current);

                    if (cached === undefined) {
                        result ??= { matches: false };
                        result.matches = next(current);
                        resultCache.set(current, result);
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
