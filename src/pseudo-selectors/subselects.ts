import * as boolbase from "boolbase";
import { parse, type Selector, SelectorType } from "css-what";

import { compileToken } from "../compile.js";
import { cacheParentResults } from "../helpers/cache.js";
import { copyOptions } from "../helpers/options.js";
import { findOne, getNextSiblings } from "../helpers/querying.js";
import { hasScopePseudo, isTraversal } from "../helpers/selectors.js";
import type { CompiledQuery, InternalOptions } from "../types.js";
import { aliases } from "./aliases.js";
import { nthOfRegex } from "./filters.js";

/** Used as a placeholder for :has. Will be replaced with the actual element. */
const PLACEHOLDER_ELEMENT = {};

/**
 * Counts compiled `:scope` tokens, to tell whether part of a selector depends
 * on the query's scope. Only differences are read, so a nested compile or a
 * throw can at most make a cache skip.
 */
export const scopeCounter = { count: 0 };

/** Added to a relative `:has()` argument; matches the element `:has()` checks. */
export const HAS_ANCHOR: Selector = {
    type: SelectorType.Pseudo,
    name: "scope",
    data: null,
};

type Subselect = <Node, ElementNode extends Node>(
    next: CompiledQuery<ElementNode>,
    subselect: Selector[][],
    options: InternalOptions<Node, ElementNode>,
    context: Node[] | undefined,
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
    if (typeof userPseudo === "function") return [];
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

const is: Subselect = (next, token, options, context) => {
    const compiledToken = compileToken(token, copyOptions(options), context);

    return compiledToken === boolbase.trueFunc
        ? next
        : compiledToken === boolbase.falseFunc
          ? boolbase.falseFunc
          : (element) => compiledToken(element) && next(element);
};

/** Pseudo selectors that compile nested selectors. */
export const subselects: Record<string, Subselect> = {
    is,
    /**
     * `:matches` and `:where` are aliases for `:is`.
     */
    matches: is,
    where: is,
    not(next, token, options, context) {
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
        context: Node[] | undefined,
    ): CompiledQuery<ElementNode> {
        const { adapter } = options;

        const copiedOptions = copyOptions(options);

        // With `relativeSubselectors`, nested selectors are relative to the element too.
        const anchor =
            options.relativeSubselectors ||
            subselect.some((s) => s.some(isTraversal))
                ? // Used as a placeholder. Will be replaced with the actual element.
                  [PLACEHOLDER_ELEMENT as unknown as ElementNode]
                : undefined;
        copiedOptions.relativeSelector = !!anchor;
        // An empty holder marks a `:has()` argument that is not relative to the element.
        copiedOptions.hasAnchor = anchor ?? [];
        const scopesBefore = scopeCounter.count;

        const compiled = compileToken(subselect, copiedOptions, context, true);

        if (compiled === boolbase.falseFunc) {
            return boolbase.falseFunc;
        }

        const shouldSkipCache =
            isContextDependent(subselect, options) ||
            // The result changes with the query's scope.
            (!!context && scopeCounter.count > scopesBefore);

        // If `compiled` is `trueFunc`, we can skip this.
        if (anchor && compiled !== boolbase.trueFunc) {
            // oxlint-disable-next-line func-style -- A declaration loses the narrowing of `anchor`.
            const hasOneFrom = (element: ElementNode, elements: Node[]) => {
                // A matcher may run this query again from inside it.
                const previous = anchor[0];
                anchor[0] = element;
                try {
                    return findOne(compiled, elements, options) !== null;
                } finally {
                    // The outermost call puts the placeholder back, so no document stays alive.
                    anchor[0] = previous;
                }
            };

            return shouldSkipCache
                ? (element) => {
                      if (!next(element)) {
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
                : cacheParentResults(next, options, (element) =>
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
            ? (element) => next(element) && hasOne(element)
            : cacheParentResults(next, options, hasOne);
    },
};
