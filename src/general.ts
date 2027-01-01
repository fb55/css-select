import { SelectorType } from "css-what";

import { type AttributeOptions, attributeRules } from "./attributes.js";
import { getElementParent, hasParent } from "./helpers/querying.js";
import { answersOf, isObject } from "./helpers/search.js";
import { lowerCaseName } from "./helpers/selectors.js";
import { compilePseudoSelector } from "./pseudo-selectors/index.js";
import type {
    Adapter,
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

/** Number of elements a walk tests before it stores answers. */
const SHORT_WALK = 8;

/**
 * Get the parent of the `:scope` element, if the context has one element.
 * @param context - Context nodes used to scope selector matching.
 * @param adapter - Adapter implementation used for DOM access.
 */
function getScopeParent<Node, ElementNode extends Node>(
    context: Node[] | undefined,
    adapter: Adapter<Node, ElementNode>,
): Node | null {
    return context?.length === 1 && adapter.isTag(context[0])
        ? adapter.getParent(context[0])
        : null;
}

/**
 * Compile a single selector token.
 * @param next - Matcher to run after this matcher succeeds.
 * @param selector - Selector used to match elements.
 * @param options - Options that control this operation.
 * @param context - Context nodes, for a pseudo-class or a walk that ends at the
 * parent of the `:scope` element.
 * @param isChained - Whether walks store answers from their first element, as
 * the tests of `next` are costly and repeat.
 * @param anchor - The context, if it holds the element `:has()` checks and the
 * selector can depend on it; answers are kept per element.
 */
export function compileGeneralSelector<Node, ElementNode extends Node>(
    next: CompiledQuery<ElementNode>,
    selector: InternalSelector,
    options: InternalOptions<Node, ElementNode>,
    context: Node[] | undefined,
    isChained: boolean,
    anchor: Node[] | undefined,
): CompiledQuery<ElementNode> {
    const { adapter, equals, cacheResults } = options;
    const direct = isChained ? 0 : SHORT_WALK;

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
                const lowerName = lowerCaseName(selector.name, options.xmlMode);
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
                name = lowerCaseName(name, options.xmlMode);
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
        case SelectorType.Descendant:
        case "_flexibleDescendant": {
            const getAnswers = answersOf<{ matches?: boolean }>(anchor);
            /**
             * Walk on from `start`, storing answers for this search. The
             * ancestors a walk tests share one answer, set when it ends:
             * `next` may run this query again or throw.
             * @param start - First ancestor to test.
             * @param stop - Ancestor at which the walk ends.
             */
            function hasMatchFrom(
                start: ElementNode,
                stop: Node | null,
            ): boolean {
                let answers = getAnswers(false);
                let result: { matches?: boolean } | undefined;
                let isMatch = false;

                for (
                    let current: ElementNode | null = start;
                    current !== null && current !== stop;
                    current = getElementParent(current, adapter)
                ) {
                    const cached = answers?.get(current as object)?.matches;
                    if (cached !== undefined) {
                        isMatch = cached;
                        break;
                    }
                    isMatch = next(current);
                    // Adapters may use numbers or strings as nodes.
                    if (isObject(current)) {
                        (answers ??= getAnswers(true))?.set(
                            current,
                            (result ??= {}),
                        );
                    }
                    if (isMatch) break;
                }

                if (result) result.matches = isMatch;
                return isMatch;
            }
            function isDescendant(element: ElementNode): boolean {
                // No match lies above the parent of the `:scope` element.
                const stop = getScopeParent(context, adapter);
                let current: ElementNode | null = element;

                for (
                    let walked = 0;
                    (current = getElementParent(current, adapter)) !== null &&
                    current !== stop;
                    walked++
                ) {
                    if (walked === direct && cacheResults !== false) {
                        // Unless `next` is costly, the first long walk stores nothing: `is(element, ".x a")` has no second one.
                        if (direct === 0 || getAnswers(false)) {
                            return hasMatchFrom(current, stop);
                        }
                        getAnswers(true);
                    }
                    if (next(current)) return true;
                }
                return false;
            }

            if (selector.type === SelectorType.Descendant) return isDescendant;

            // Include element itself, only used while querying an array
            return (element) => next(element) || isDescendant(element);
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
            const shouldCache = cacheResults !== false && !adapter.equals;
            /**
             * The siblings that a scan passed: none before them matches. Used
             * when the last sibling comes first, as in cheerio's
             * `prevAll(".x ~ li")`.
             */
            const getPassed = answersOf<true>(anchor);
            /** Per parent object, or per first sibling of a list without one, the scan of the list. */
            const getScans = answersOf<{
                parent: Node | null;
                scanned: number;
                isMatch: boolean;
            }>(anchor);
            /**
             * Scan each list once per search, in document order up to its
             * first match, going on where the last scan stopped.
             * @param element - Element whose earlier siblings are tested.
             * @param siblings - The siblings of the element.
             * @param tested - Number of siblings the caller tested.
             */
            function hasMatchBefore(
                element: ElementNode,
                siblings: Node[],
                tested: number,
            ): boolean {
                const passed = getPassed(true) ?? new WeakMap();
                if (passed.has(element as object)) return false;
                const scans = getScans(true) ?? new WeakMap();
                const parent = adapter.getParent(element);
                const key =
                    isObject(parent) || typeof parent === "function"
                        ? parent
                        : (siblings[0] as object);
                let scan = scans.get(key);
                // Lists with other parents can share a first sibling, or have it as parent.
                if (!scan || scan.parent !== parent) {
                    scan = { parent, scanned: tested, isMatch: false };
                    scans.set(key, scan);
                }
                // `element` was not passed, so it follows the match.
                if (scan.isMatch) return true;
                // The scan is updated after `next` returns, which may run this query again.
                for (
                    let index = scan.scanned;
                    index < siblings.length;
                    index++
                ) {
                    const sibling = siblings[index];
                    if (sibling === element) {
                        scan.scanned = index;
                        return false;
                    }
                    if (
                        adapter.isTag(sibling) &&
                        hasParent(sibling, parent, adapter, equals)
                    ) {
                        if (isObject(sibling)) passed.set(sibling, true);
                        if (next(sibling)) {
                            scan.scanned = index + 1;
                            return (scan.isMatch = true);
                        }
                    }
                }
                scan.scanned = siblings.length;
                return false;
            }

            return function isSibling(element: ElementNode): boolean {
                const parent = getScopeParent(context, adapter);
                // Only siblings of the `:scope` element follow it.
                if (parent !== null && adapter.getParent(element) !== parent) {
                    return false;
                }
                const siblings = adapter.getSiblings(element);

                // Callbacks in `next` may resize the list during the scan.
                for (let index = 0; index < siblings.length; index++) {
                    const sibling = siblings[index];
                    if (equals(element, sibling)) return false;
                    if (
                        index === direct &&
                        shouldCache &&
                        isObject(element) &&
                        isObject(siblings[0])
                    ) {
                        // Unless `next` is costly, the first long scan stores nothing: `is(element, ".x ~ li")` has no second one.
                        if (direct === 0 || getScans(false)) {
                            return hasMatchBefore(element, siblings, index);
                        }
                        getScans(true);
                    }
                    if (
                        adapter.isTag(sibling) &&
                        next(sibling) &&
                        hasParent(
                            sibling,
                            adapter.getParent(element),
                            adapter,
                            equals,
                        )
                    ) {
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
                const parent = adapter.getParent(element);
                let index = siblings.findIndex((node) => equals(element, node));
                if (index === -1) index = siblings.length;

                while (index-- > 0) {
                    const sibling = siblings[index];
                    if (
                        adapter.isTag(sibling) &&
                        hasParent(sibling, parent, adapter, equals)
                    ) {
                        return next(sibling);
                    }
                }

                return false;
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
