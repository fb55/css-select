import * as boolbase from "boolbase";
import { type Selector, SelectorType, type TagSelector } from "css-what";

import { compileGeneralSelector } from "./general.js";
import { getElementParent } from "./helpers/querying.js";
import {
    getQuality,
    hasScopePseudo,
    isTraversal,
    lowerCaseName,
    sortRules,
} from "./helpers/selectors.js";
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
 * Put `SCOPE_TOKEN` in front of relative selectors. Inside `:has()`, it stands
 * for the element `:has()` checks.
 *
 * CSS 4 Spec (Draft): 3.4.1. Absolutizing a Relative Selector
 * https://www.w3.org/TR/selectors4/#absolutizing
 * @param token - Selector tokens, changed in place.
 * @param options - Options of the selector.
 * @param options.adapter - Adapter implementation used for DOM access.
 * @param options.hasAnchor - Set inside `:has()`.
 * @param context - Context nodes of the query.
 * @param isHasSubselector - Whether `token` is the argument of a `:has()`.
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
            // A `:has()` argument is relative to its element, even with `:scope`.
            (isHasSubselector || !t.some(hasScopePseudo))
        ) {
            t.unshift(DESCENDANT_TOKEN);
        } else {
            continue;
        }

        t.unshift(SCOPE_TOKEN);
    }
}

// Whether a rule is a combinator that tests many elements.
function isWalk({ type }: InternalSelector): boolean {
    return (
        type === SelectorType.Descendant ||
        type === "_flexibleDescendant" ||
        type === SelectorType.Sibling
    );
}

/**
 * Compile a parsed selector token into an executable query function.
 * @param token - Selector token(s) to compile, changed in place.
 * @param options - Options that control this operation.
 * @param compilationContext - Compilation context for relative selector handling.
 * @param isHasSubselector - Whether this is the outer selector of a :has pseudo.
 * @param shouldTrackNextSiblings - Whether a list that matches every element (such as `*, + p`) may still set `shouldTestNextSiblings`; only for top-level queries.
 */
export function compileToken<Node, ElementNode extends Node>(
    token: InternalSelector[][],
    options: InternalOptions<Node, ElementNode>,
    compilationContext?: Node[] | Node,
    isHasSubselector = false,
    shouldTrackNextSiblings = false,
): CompiledQuery<ElementNode> {
    for (const rules of token) {
        sortRules(rules);
    }

    const {
        context = compilationContext,
        rootFunc: rootFunction = boolbase.trueFunc,
        hasAnchor,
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
                (lowerCaseTags ?? !xmlMode)
                    ? lowerCaseName(name, xmlMode)
                    : name,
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
                // In `:has()`, only what nested selectors are relative to.
                (hasAnchor
                    ? first === SCOPE_TOKEN && !isHasSubselector
                    : isArrayContext) &&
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
        const anchor =
            options.relativeSubselectors || rules[0] === SCOPE_TOKEN
                ? hasAnchor
                : undefined;
        /** What `SCOPE_TOKEN` matches. */
        const scope = anchor ?? finalContext;
        const isCustomScope = options.pseudos?.["scope"] !== undefined;
        /** Combinators in `next` that test many elements, and in all `rules`. */
        let walks = 0;
        let allWalks: number | undefined;
        // Relative to the `:has()` element, or to the one context element.
        const isScopeRelative =
            !options.adapter.equals &&
            rules[0] === SCOPE_TOKEN &&
            scope?.length !== 0 &&
            !isCustomScope;
        // A match lies below the parent of the `:scope` element.
        const isBelowScopeParent =
            isScopeRelative &&
            (anchor !== undefined ||
                rules[1].type === SelectorType.Sibling ||
                rules[1].type === SelectorType.Adjacent) &&
            rules.every((rule) => rule.type !== SelectorType.Parent);

        for (const rule of rules) {
            // Each step would run the walks in `next` again, except the last walk's: it starts once per candidate.
            const isChained =
                hasExpensiveSubselector ||
                (walks >= 2 &&
                    (rule.type !== SelectorType.Descendant ||
                        walks + 1 <
                            (allWalks ??= rules.filter(isWalk).length)));
            // Other matchers must not keep the context nodes in memory.
            const needsContext =
                rule.type === SelectorType.Sibling
                    ? isScopeRelative && rule === rules[1]
                    : isBelowScopeParent ||
                      (rule === FLEXIBLE_DESCENDANT_TOKEN &&
                          !anchor &&
                          !isCustomScope);
            next =
                rule === SCOPE_TOKEN && anchor
                    ? isAnchor(next, anchor, options)
                    : compileGeneralSelector(
                          next,
                          rule,
                          options,
                          rule.type === SelectorType.Pseudo
                              ? finalContext
                              : needsContext
                                ? scope
                                : undefined,
                          isChained,
                          anchor,
                      );

            if (!isUniversal && getQuality(rule) === 0) {
                hasExpensiveSubselector = true;
            } else if (isWalk(rule)) {
                walks++;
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

// Match the element `:has()` checks, also if the user defines `:scope`.
function isAnchor<Node, ElementNode extends Node>(
    next: CompiledQuery<ElementNode>,
    anchor: Node[],
    { equals }: InternalOptions<Node, ElementNode>,
): CompiledQuery<ElementNode> {
    return (element) => equals(anchor[0], element) && next(element);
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
