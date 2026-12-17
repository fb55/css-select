import * as boolbase from "boolbase";
import { type Selector, SelectorType } from "css-what";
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
 */
export function compileToken<Node, ElementNode extends Node>(
    selector: InternalSelector[][],
    options: InternalOptions<Node, ElementNode>,
    compilationContext?: Node[] | Node,
    isHasSubselector = false,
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

    let shouldTestNextSiblings = false;
    let query: CompiledQuery<ElementNode> = boolbase.falseFunc;
    // Three or more alternatives are tested in a loop; two match faster as one closure.
    const alternatives: CompiledQuery<ElementNode>[] | undefined =
        token.length > 2 ? [] : undefined;

    combineLoop: for (const rules of token) {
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
                compileToken,
                hasExpensiveSubselector,
            );

            const quality = getQuality(rule);

            if (quality === 0) {
                hasExpensiveSubselector = true;
            }

            // If the sub-selector won't match any elements, skip it.
            if (next === boolbase.falseFunc) {
                continue combineLoop;
            }
        }

        // If we have a function that always returns true, we can stop here.
        if (next === rootFunction) {
            return rootFunction;
        }

        if (alternatives === undefined) {
            query = query === boolbase.falseFunc ? next : or(query, next);
        } else {
            alternatives.push(next);
        }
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

    query.shouldTestNextSiblings = shouldTestNextSiblings;

    return query;
}

function or<T>(a: Predicate<T>, b: Predicate<T>): Predicate<T> {
    return (element) => a(element) || b(element);
}
