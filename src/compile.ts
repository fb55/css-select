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
const HAS_ANCHOR_TOKEN: InternalSelector = {
    type: "_hasAnchor",
};
const SCOPE_TOKEN: Selector = {
    type: SelectorType.Pseudo,
    name: "scope",
    data: null,
};

/*
 * CSS 4 Spec (Draft): 3.4.1. Absolutizing a Relative Selector
 * https://www.w3.org/TR/selectors4/#absolutizing
 */
function absolutize<Node, ElementNode extends Node>(
    token: InternalSelector[][],
    { adapter, hasAnchor }: InternalOptions<Node, ElementNode>,
    context: Node[] | undefined,
    isHasSubselector: boolean,
) {
    if (isHasSubselector || hasAnchor) {
        for (const t of token) {
            if (t.length === 0) {
                continue;
            }
            if (isTraversal(t[0]) && t[0].type !== SelectorType.Descendant) {
                // Don't continue in else branch
            } else if (
                hasAnchor &&
                (isHasSubselector || !t.some(hasScopePseudo))
            ) {
                if (t[0].type !== SelectorType.Descendant) {
                    t.unshift(DESCENDANT_TOKEN);
                }
            } else {
                continue;
            }

            t.unshift(HAS_ANCHOR_TOKEN);
        }
        return;
    }

    // TODO Use better check if the context is a document
    const hasContext = !!context?.every(
        (element) =>
            adapter.isTag(element) &&
            getElementParent(element, adapter) !== null,
    );

    for (const t of token) {
        if (
            t.length > 0 &&
            isTraversal(t[0]) &&
            t[0].type !== SelectorType.Descendant
        ) {
            // Don't continue in else branch
        } else if (hasContext && !t.some(hasScopePseudo)) {
            t.unshift(DESCENDANT_TOKEN);
        } else {
            continue;
        }

        t.unshift(SCOPE_TOKEN);
    }
}

/**
 * Compile a parsed selector token into an executable query function.
 * @param selector Selector token(s) to compile. The lists of tokens are left as they are.
 * @param options Options that control this operation.
 * @param compilationContext Compilation context for relative selector handling.
 * @param isHasSubselector Whether this is the outer selector of a :has pseudo.
 * @param shouldTrackNextSiblings Whether a list that matches every element (such as `*, + p`) may still set `shouldTestNextSiblings`; only for top-level queries.
 */
export function compileToken<Node, ElementNode extends Node>(
    selector: InternalSelector[][],
    options: InternalOptions<Node, ElementNode>,
    compilationContext?: Node[] | Node,
    isHasSubselector = false,
    shouldTrackNextSiblings = false,
): CompiledQuery<ElementNode> {
    // Sort and anchor copies of the lists, so that compiling twice gives the same result.
    const token = selector.map((rules) => [...rules]);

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
            const isScope =
                first.type === SelectorType.Pseudo && first.name === "scope";
            const isAnchor = first.type === "_hasAnchor";

            if (!(isScope || isAnchor)) {
                // Ignore
            } else if (
                ((isScope && isArrayContext) ||
                    // Only the anchor the outer :has selector adds is excluded.
                    (isAnchor && !isHasSubselector)) &&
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

        for (const rule of rules) {
            next = compileGeneralSelector(
                next,
                rule,
                options,
                finalContext,
                hasExpensiveSubselector,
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
