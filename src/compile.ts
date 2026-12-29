import * as boolbase from "boolbase";
import { type Selector, SelectorType, type TagSelector } from "css-what";

import { compileGeneralSelector } from "./general.js";
import { getElementParent } from "./helpers/querying.js";
import {
    getQuality,
    hasScopePseudo,
    isTraversal,
    sortRules,
} from "./helpers/selectors.js";
import { HAS_ANCHOR, scopeCounter } from "./pseudo-selectors/subselects.js";
import type {
    CompiledQuery,
    InternalOptions,
    InternalSelector,
    Predicate,
} from "./types.js";

const DESCENDANT_TOKEN: Selector = { type: SelectorType.Descendant };
const FLEXIBLE_DESCENDANT_TOKEN: InternalSelector = {
    type: "_flexibleDescendant",
};
const SCOPE_TOKEN: Selector = {
    type: SelectorType.Pseudo,
    name: "scope",
    data: null,
};

/**
 * Put the element a relative selector starts from in front of it: the element
 * `:has()` checks (`HAS_ANCHOR`) inside `:has()`, and `:scope` everywhere else.
 * Changes the lists in `token`.
 *
 * CSS 4 Spec (Draft): 3.4.1. Absolutizing a Relative Selector
 * https://www.w3.org/TR/selectors4/#absolutizing
 * @param token - The selector list, with one list of tokens per alternative.
 * @param options - Options the selector is compiled with.
 * @param options.adapter - Adapter used to check whether the context is a document.
 * @param options.hasAnchor - Set inside `:has()`, also for selectors nested in its argument.
 * @param context - The context of the query as a list, if it has one.
 * @param isHasSubselector - Whether `token` is the argument of a `:has()`, such
 * as `> a` in `:has(> a)`. False for a selector nested in that argument, such as
 * `b` in `:has(:is(b))`, and outside `:has()`.
 */
function absolutize<Node, ElementNode extends Node>(
    token: InternalSelector[][],
    { adapter, hasAnchor }: InternalOptions<Node, ElementNode>,
    context: Node[] | undefined,
    isHasSubselector: boolean,
) {
    // TODO Use better check if the context is a document
    const hasContext =
        !!hasAnchor ||
        !!context?.every(
            (element) =>
                adapter.isTag(element) &&
                getElementParent(element, adapter) !== null,
        );

    for (const t of token) {
        if (
            t.length > 0 &&
            isTraversal(t[0]) &&
            (hasAnchor || t[0].type !== SelectorType.Descendant)
        ) {
            // Don't continue in else branch
        } else if (
            hasContext &&
            // A `:has()` argument is relative to its anchor, even with `:scope`.
            (isHasSubselector || !t.some(hasScopePseudo))
        ) {
            t.unshift(DESCENDANT_TOKEN);
        } else {
            continue;
        }

        t.unshift(hasAnchor ? HAS_ANCHOR : SCOPE_TOKEN);
    }
}

/**
 * Compile a parsed selector token into an executable query function.
 * @param token - Selector token(s) to compile.
 * @param options - Options that control this operation.
 * @param compilationContext - Compilation context for relative selector handling.
 * @param isHasSubselector - Whether `token` is the argument of a `:has()`, and not a selector nested in that argument.
 * @param shouldTrackNextSiblings - Whether a list that matches every element (such as `*, + p`) may still set `shouldTestNextSiblings`; only for top-level queries.
 * @param isOwned - Whether no one else holds the selector's lists, as after parsing it for this compile.
 */
export function compileToken<Node, ElementNode extends Node>(
    token: InternalSelector[][],
    options: InternalOptions<Node, ElementNode>,
    compilationContext?: Node[] | Node,
    isHasSubselector = false,
    shouldTrackNextSiblings = false,
    isOwned = false,
): CompiledQuery<ElementNode> {
    // Compile copies, so the caller's selector can be compiled again.
    if (!isOwned) token = token.map((rules) => [...rules]);

    for (const rules of token) {
        sortRules(rules);
    }

    const {
        context = compilationContext,
        rootFunc: rootFunction = boolbase.trueFunc,
    } = options;

    const isArrayContext = Array.isArray(context);

    const finalContext =
        context && (Array.isArray(context) ? context : [context]);

    // Check if the selector is relative
    if (options.relativeSelector !== false) {
        absolutize(token, options, finalContext, isHasSubselector);
    } else if (token.some((t) => t.length > 0 && isTraversal(t[0]))) {
        throw new Error(
            "Relative selectors are not allowed when the `relativeSelector` option is disabled, or in nested selectors unless `relativeSubselectors` is enabled",
        );
    }

    if (
        token.length > 2 &&
        rootFunction === boolbase.trueFunc &&
        token.every(
            (rules): rules is [TagSelector] =>
                rules.length === 1 &&
                rules[0].type === SelectorType.Tag &&
                rules[0].namespace == null,
        )
    ) {
        const { adapter, xmlMode, lowerCaseTags } = options;
        const names = new Set(
            token.map(([{ name }]) =>
                !xmlMode || lowerCaseTags ? name.toLowerCase() : name,
            ),
        );
        function isMatch(element: ElementNode): boolean {
            return names.has(adapter.getName(element));
        }
        isMatch.shouldTestNextSiblings = false;
        return isMatch;
    }

    let shouldTestNextSiblings = false;
    let hasLiveSiblingAlternative = false;
    // Set once an alternative matches every element, such as `*`: the whole list then does too.
    let isUniversal = false;
    let query: CompiledQuery<ElementNode> = boolbase.falseFunc;
    // Three or more alternatives are tested in a loop; two match faster as one closure.
    const alternatives: CompiledQuery<ElementNode>[] | undefined =
        token.length > 2 ? [] : undefined;

    combineLoop: for (const rules of token) {
        let isNextSibling = false;

        if (rules.length >= 2) {
            const [first, second] = rules;

            if (first.type !== SelectorType.Pseudo || first.name !== "scope") {
                // Ignore
            } else if (
                // Only the anchor the outer :has selector adds is excluded.
                (first === HAS_ANCHOR
                    ? !isHasSubselector
                    : // In a `:has()` argument, `:scope` descendants stay strict.
                      isArrayContext && !options.hasAnchor) &&
                second.type === SelectorType.Descendant
            ) {
                rules[1] = FLEXIBLE_DESCENDANT_TOKEN;
            } else if (
                second.type === SelectorType.Adjacent ||
                second.type === SelectorType.Sibling
            ) {
                isNextSibling = true;
                shouldTestNextSiblings = true;
            }
        }

        let next = rootFunction;
        let hasExpensiveSubselector = false;
        const scopesBefore = scopeCounter.count;
        // With `relativeSubselectors`, nested selectors can depend on the anchor too.
        const anchor =
            rules[0] === HAS_ANCHOR || options.relativeSubselectors
                ? options.hasAnchor
                : undefined;

        for (const rule of rules) {
            next = compileGeneralSelector(
                next,
                rule,
                options,
                finalContext,
                hasExpensiveSubselector,
                scopeCounter.count > scopesBefore,
                anchor,
            );

            if (!isUniversal && getQuality(rule) === 0) {
                hasExpensiveSubselector = true;
            }

            // If the sub-selector won't match any elements, skip it.
            if (next === boolbase.falseFunc) {
                continue combineLoop;
            }
        }

        hasLiveSiblingAlternative ||= isNextSibling;

        // Compile remaining alternatives for errors and sibling flags.
        if (isUniversal || next === rootFunction) {
            isUniversal = true;
            continue;
        }

        if (alternatives === undefined) {
            query = query === boolbase.falseFunc ? next : or(query, next);
        } else {
            alternatives.push(next);
        }
    }

    if (isUniversal) {
        return shouldTrackNextSiblings && hasLiveSiblingAlternative
            ? withNextSiblings(rootFunction)
            : rootFunction;
    }

    if (alternatives !== undefined && alternatives.length > 0) {
        query =
            alternatives.length === 1
                ? alternatives[0]
                : (element) => {
                      for (const alternative of alternatives) {
                          if (alternative(element)) return true;
                      }
                      return false;
                  };
    }

    // `boolbase.falseFunc` is shared; it never matches, so it needs no flag.
    if (query !== boolbase.falseFunc) {
        query.shouldTestNextSiblings = shouldTestNextSiblings;
    }

    return query;
}

function or<T>(a: Predicate<T>, b: Predicate<T>): Predicate<T> {
    return (element) => a(element) || b(element);
}

// Separate scope so the wrapper does not retain compileToken's locals.
function withNextSiblings<T>(predicate: Predicate<T>): CompiledQuery<T> {
    function isMatch(element: T): boolean {
        return predicate(element);
    }
    isMatch.shouldTestNextSiblings = true;
    return isMatch;
}
