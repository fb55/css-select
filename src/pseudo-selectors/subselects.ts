import * as boolbase from "boolbase";
import { parse, type Selector, SelectorType } from "css-what";
import { cacheParentResults } from "../helpers/cache.js";
import { copyOptions } from "../helpers/options.js";
import { findOne, getNextSiblings } from "../helpers/querying.js";
import { hasScopePseudo, isTraversal } from "../helpers/selectors.js";
import type { CompiledQuery, CompileToken, InternalOptions } from "../types.js";
import { aliases } from "./aliases.js";
import { nthOfRegex } from "./filters.js";

/** Used as a placeholder for :has. Will be replaced with the actual element. */
export const PLACEHOLDER_ELEMENT = {};

type Subselect = <Node, ElementNode extends Node>(
    next: CompiledQuery<ElementNode>,
    subselect: Selector[][],
    options: InternalOptions<Node, ElementNode>,
    context: Node[] | undefined,
    compileToken: CompileToken<Node, ElementNode>,
) => CompiledQuery<ElementNode>;

/**
 * Check if the selector has any properties that rely on the current element.
 * If not, we can cache the result of the selector.
 *
 * We can't cache selectors that start with a traversal (e.g. `>`, `+`, `~`),
 * or include a `:scope`. With `relativeSubselectors`, nested selectors are
 * relative to the element as well, so one with a traversal anywhere also
 * relies on it.
 * @param selector - The selector to check.
 * @param options - Options of the selector, used for its aliases.
 * @param isNested - Whether the selector is nested in the `:has()` argument.
 * @returns Whether the selector has any properties that rely on the current element.
 */
function isContextDependent<Node, ElementNode extends Node>(
    selector: Selector[][],
    options: InternalOptions<Node, ElementNode>,
    isNested = false,
): boolean {
    return selector.some(
        (sel) =>
            sel.length > 0 &&
            ((isNested ? sel.some(isTraversal) : isTraversal(sel[0])) ||
                sel.some(
                    (t) =>
                        hasScopePseudo(t) ||
                        (!!options.relativeSubselectors &&
                            isContextDependent(
                                getNestedSelector(t, options),
                                options,
                                true,
                            )),
                )),
    );
}

/**
 * Get the selector a token compiles with the element as context: the argument
 * of `:is()` and similar, an alias, or the `of S` part of `:nth-child()`.
 * @param token - The token to check.
 * @param options - Options of the selector, used for its aliases.
 * @param options.pseudos - User-defined pseudo-classes, which may be aliases.
 * @returns The nested selector, or an empty list.
 */
function getNestedSelector<Node, ElementNode extends Node>(
    token: Selector,
    { pseudos }: InternalOptions<Node, ElementNode>,
): Selector[][] {
    if (token.type !== SelectorType.Pseudo) return [];
    if (Array.isArray(token.data)) {
        // A nested `:has()` has its own anchor.
        return token.name === "has" ? [] : token.data;
    }
    const userPseudo =
        pseudos && Object.hasOwn(pseudos, token.name)
            ? pseudos[token.name]
            : undefined;
    if (token.data == null) {
        const alias =
            typeof userPseudo === "string" ? userPseudo : aliases[token.name];
        return typeof alias === "string" ? parse(alias) : [];
    }
    const ofMatch =
        userPseudo === undefined &&
        (token.name === "nth-child" || token.name === "nth-last-child") &&
        token.data.match(nthOfRegex);
    return ofMatch ? parse(ofMatch[2].trim()) : [];
}

/**
 * Check if a `:has()` argument starts with `+` or `~` (or `:scope +`,
 * `:scope ~`): the selectors `compileToken` marks with
 * `shouldTestNextSiblings`, which search the element's next siblings too.
 * @param selector - The selector to check.
 * @returns Whether the selector tests the element's next siblings.
 */
function isNextSiblingSelector(selector: Selector[]): boolean {
    const first = selector.at(0);
    const combinator =
        first?.type === SelectorType.Pseudo && first.name === "scope"
            ? selector.at(1)
            : first;
    return (
        combinator?.type === SelectorType.Adjacent ||
        combinator?.type === SelectorType.Sibling
    );
}

const is: Subselect = (next, token, options, context, compileToken) => {
    const compiledToken = compileToken(token, copyOptions(options), context);

    return compiledToken === boolbase.trueFunc
        ? next
        : compiledToken === boolbase.falseFunc
          ? boolbase.falseFunc
          : (element) => compiledToken(element) && next(element);
};

/*
 * :not, :has, :is, :matches and :where have to compile selectors
 * doing this in src/pseudos.ts would lead to circular dependencies,
 * so we add them here
 */
/** Pseudo selectors that compile nested selectors. */
export const subselects: Record<string, Subselect> = {
    is,
    /**
     * `:matches` and `:where` are aliases for `:is`.
     */
    matches: is,
    where: is,
    not(next, token, options, context, compileToken) {
        const compiledToken = compileToken(
            token,
            copyOptions(options),
            context,
        );

        return compiledToken === boolbase.falseFunc
            ? next
            : compiledToken === boolbase.trueFunc
              ? boolbase.falseFunc
              : (element) => !compiledToken(element) && next(element);
    },
    has<Node, ElementNode extends Node>(
        next: CompiledQuery<ElementNode>,
        subselect: Selector[][],
        options: InternalOptions<Node, ElementNode>,
        _context: Node[] | undefined,
        compileToken: CompileToken<Node, ElementNode>,
    ): CompiledQuery<ElementNode> {
        const { adapter } = options;

        const copiedOptions = copyOptions(options);
        copiedOptions.relativeSelector = true;

        // With `relativeSubselectors`, nested selectors are relative to the element too.
        const context =
            options.relativeSubselectors ||
            subselect.some((s) => s.some(isTraversal))
                ? // Used as a placeholder. Will be replaced with the actual element.
                  [PLACEHOLDER_ELEMENT as unknown as ElementNode]
                : undefined;
        // A sibling selector in the list keeps both groups uncached.
        const shouldSkipCache = isContextDependent(subselect, options);

        /**
         * Match elements that pass `hasNext` and have a node matching one of
         * `selectors` among their children (and, for sibling selectors, their
         * next siblings).
         * @param hasNext - Matcher to run before searching.
         * @param selectors - Selectors that all search the same nodes.
         * @returns The compiled matcher.
         */
        function compileHas(
            hasNext: CompiledQuery<ElementNode>,
            selectors: Selector[][],
        ): CompiledQuery<ElementNode> {
            const compiled = compileToken(
                selectors,
                copiedOptions,
                context,
                true,
            );

            if (compiled === boolbase.falseFunc) {
                return boolbase.falseFunc;
            }

            // If `compiled` is `trueFunc`, we can skip this.
            if (context && compiled !== boolbase.trueFunc) {
                const hasOneFrom = (element: ElementNode, elements: Node[]) => {
                    context[0] = element;
                    try {
                        return findOne(compiled, elements, options) !== null;
                    } finally {
                        // Don't keep the last checked element's document alive.
                        context[0] =
                            PLACEHOLDER_ELEMENT as unknown as ElementNode;
                    }
                };

                return shouldSkipCache
                    ? (element) => {
                          if (!hasNext(element)) {
                              return false;
                          }

                          const childs = adapter.getChildren(element);

                          return hasOneFrom(
                              element,
                              compiled.shouldTestNextSiblings
                                  ? [
                                        ...childs,
                                        ...getNextSiblings(element, adapter),
                                    ]
                                  : childs,
                          );
                      }
                    : cacheParentResults(hasNext, options, (element) =>
                          hasOneFrom(element, adapter.getChildren(element)),
                      );
            }

            function hasOne(element: ElementNode) {
                return (
                    findOne(compiled, adapter.getChildren(element), options) !==
                    null
                );
            }

            return shouldSkipCache
                ? (element) => hasNext(element) && hasOne(element)
                : cacheParentResults(hasNext, options, hasOne);
        }

        const siblingSelectors = subselect.filter(isNextSiblingSelector);

        if (
            siblingSelectors.length === 0 ||
            siblingSelectors.length === subselect.length
        ) {
            return compileHas(next, subselect);
        }

        // In a mixed list, only the sibling selectors search the next siblings.
        const hasChild = compileHas(
            boolbase.trueFunc,
            subselect.filter((selector) => !isNextSiblingSelector(selector)),
        );
        const hasSibling = compileHas(boolbase.trueFunc, siblingSelectors);

        return (element) =>
            next(element) && (hasChild(element) || hasSibling(element));
    },
};
