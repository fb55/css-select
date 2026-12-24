/* eslint-disable unicorn/prefer-includes-over-repeated-comparisons -- Keep selector quality comparisons allocation free. */
import {
    AttributeAction,
    type AttributeSelector,
    isTraversal as isTraversalBase,
    parse,
    SelectorType,
    type Traversal,
} from "css-what";
import { nthOfRegex } from "../pseudo-selectors/filters.js";
import type { InternalSelector } from "../types.js";

/**
 * Check whether a selector token performs traversal.
 * @param token Selector token(s) to compile.
 */
export function isTraversal(token: InternalSelector): token is Traversal {
    return token.type === "_flexibleDescendant" || isTraversalBase(token);
}

/**
 * Sort the parts of the passed selector, as there is potential for
 * optimization (some types of selectors are faster than others).
 * @param array Selector to sort
 */
export function sortRules(array: InternalSelector[]): void {
    const ratings = array.map(getQuality);
    // Insertion sort is quadratic; past eight moves per token, the built-in sort takes over.
    let moves = 8 * array.length;

    insertion: for (let index = 1; index < array.length; index++) {
        const procNew = ratings[index];

        if (procNew < 0) {
            continue;
        }

        // Use insertion sort to move the token to the correct position.
        for (
            let currentIndex = index;
            currentIndex > 0 && procNew < ratings[currentIndex - 1];
            currentIndex--
        ) {
            if (--moves < 0) {
                break insertion;
            }

            const token = array[currentIndex];
            array[currentIndex] = array[currentIndex - 1];
            array[currentIndex - 1] = token;
            ratings[currentIndex] = ratings[currentIndex - 1];
            ratings[currentIndex - 1] = procNew;
        }
    }

    if (moves < 0) {
        /*
         * No swap moves a token past a traversal or a token of equal quality,
         * so a stable sort by compound, then quality, gives the same order.
         */
        let compound = 0;
        const compounds: number[] = [];
        const order: number[] = [];
        for (let index = 0; index < array.length; index++) {
            compounds.push(ratings[index] < 0 ? ++compound : compound);
            order.push(index);
        }
        const tokens = [...array];

        order.sort(
            (a, b) => compounds[a] - compounds[b] || ratings[a] - ratings[b],
        );

        for (let index = 0; index < array.length; index++) {
            if (order[index] !== index) {
                array[index] = tokens[order[index]];
            }
        }
    }
}

function getAttributeQuality(token: AttributeSelector): number {
    switch (token.action) {
        case AttributeAction.Exists: {
            return 10;
        }
        case AttributeAction.Equals: {
            // Prefer ID selectors (eg. #ID)
            return token.name === "id" ? 9 : 8;
        }
        case AttributeAction.Not: {
            return 7;
        }
        case AttributeAction.Start: {
            return 6;
        }
        case AttributeAction.End: {
            return 6;
        }
        case AttributeAction.Any: {
            return 5;
        }
        case AttributeAction.Hyphen: {
            return 4;
        }
        case AttributeAction.Element: {
            return 3;
        }
    }
}

/**
 * Determine the quality of the passed token. The higher the number, the
 * faster the token is to execute.
 * @param token Token to get the quality of.
 * @returns The token's quality.
 */
export function getQuality(token: InternalSelector): number {
    switch (token.type) {
        case SelectorType.Universal: {
            return 50;
        }
        case SelectorType.Tag: {
            return 30;
        }
        case SelectorType.Attribute: {
            return Math.floor(
                getAttributeQuality(token) /
                    // `ignoreCase` adds some overhead, half the result if applicable.
                    (token.ignoreCase ? 2 : 1),
            );
        }
        case SelectorType.Pseudo: {
            return token.data
                ? token.name === "has" ||
                  token.name === "contains" ||
                  token.name === "icontains"
                    ? // Expensive in any case — run as late as possible.
                      0
                    : Array.isArray(token.data)
                      ? // Eg. `:is`, `:not`
                        Math.max(
                            // If we have traversals, try to avoid executing this selector
                            0,
                            Math.min(
                                ...token.data.map((d) =>
                                    Math.min(...d.map(getQuality)),
                                ),
                            ),
                        )
                      : 2
                : 3;
        }
        default: {
            return -1;
        }
    }
}

/**
 * Check whether a token may read the query context: `:scope`, also when it
 * is nested or hidden behind a user-defined alias.
 * @param t Selector token under inspection.
 * @param pseudos User-defined pseudo-classes, which may be aliases.
 */
export function canReadContext(
    t: InternalSelector,
    pseudos: Record<string, unknown> | undefined,
): boolean {
    return (
        t.type === SelectorType.Pseudo &&
        (t.name === "scope" ||
            (!!pseudos &&
                Object.hasOwn(pseudos, t.name) &&
                typeof pseudos[t.name] === "string") ||
            (Array.isArray(t.data) &&
                t.data.some((data) =>
                    data.some((token) => canReadContext(token, pseudos)),
                )) ||
            ((t.name === "nth-child" || t.name === "nth-last-child") &&
                typeof t.data === "string" &&
                canNthOfReadContext(t.data, pseudos)))
    );
}

/**
 * Check whether the `of S` part of an `:nth-child()` argument can read the
 * context. The part stays a string until the pseudo is compiled.
 * @param argument The pseudo's argument.
 * @param pseudos User-defined pseudo-classes.
 * @returns Whether the selector list can read the context. `true` when it does
 * not parse, so the caller stays on the safe side.
 */
function canNthOfReadContext(
    argument: string,
    pseudos: Record<string, unknown> | undefined,
): boolean {
    const ofMatch = argument.match(nthOfRegex);
    if (!ofMatch) return false;

    try {
        return parse(ofMatch[2].trim()).some((selector) =>
            selector.some((token) => canReadContext(token, pseudos)),
        );
    } catch {
        return true;
    }
}

/**
 * Check whether a token or nested token includes `:scope`.
 * @param t Selector token under inspection.
 */
export function hasScopePseudo(t: InternalSelector): boolean {
    return (
        t.type === SelectorType.Pseudo &&
        (t.name === "scope" ||
            (Array.isArray(t.data) &&
                t.data.some((data) => data.some(hasScopePseudo))))
    );
}
