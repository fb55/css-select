/*
 * Pseudo selectors
 *
 * Pseudo selectors are available in three forms:
 *
 * 1. Filters are called when the selector is compiled and return a function
 *  that has to return either false, or the results of `next()`.
 * 2. Pseudos are called on execution. They have to return a boolean.
 * 3. Subselects work like filters, but have an embedded selector that will be run separately.
 *
 * Filters are great if you want to do some pre-processing, or change the call order
 * of `next()` and your code.
 * Pseudos should be used to implement simple checks.
 */

import { type PseudoSelector, parse } from "css-what";

import { copyOptions } from "../helpers/options.js";
import type { CompiledQuery, InternalOptions } from "../types.js";
import { aliases } from "./aliases.js";
import { filters, followSelect } from "./filters.js";
import { pseudos, verifyPseudoArguments } from "./pseudos.js";
import { subselects } from "./subselects.js";

/**
 * Compile a pseudo selector into an executable query function.
 * @param next - Matcher to run after this matcher succeeds.
 * @param selector - Selector used to match elements.
 * @param options - Options that control this operation.
 * @param context - Context nodes used to scope selector matching.
 */
export function compilePseudoSelector<Node, ElementNode extends Node>(
    next: CompiledQuery<ElementNode>,
    selector: PseudoSelector,
    options: InternalOptions<Node, ElementNode>,
    context: Node[] | undefined,
): CompiledQuery<ElementNode> {
    const { name, data } = selector;

    if (Array.isArray(data)) {
        if (!Object.hasOwn(subselects, name)) {
            throw new Error(`Unknown pseudo-class :${name}(${data})`);
        }

        return subselects[name](next, data, options, context);
    }

    const userPseudo =
        options.pseudos && Object.hasOwn(options.pseudos, name)
            ? options.pseudos[name]
            : undefined;

    if (typeof userPseudo === "function") {
        verifyPseudoArguments(userPseudo, name, data, 1);

        return (element) => userPseudo(element, data) && next(element);
    }

    const stringPseudo =
        typeof userPseudo === "string" ? userPseudo : aliases[name];

    if (typeof stringPseudo === "string") {
        if (data != null) {
            throw new Error(`Pseudo ${name} doesn't have any arguments`);
        }

        // The alias has to be parsed here, to make sure options are respected.
        const alias = parse(stringPseudo);
        /*
         * A built-in alias stands for one pseudo-class: keep it absolute.
         * A string in `options.pseudos` gets the caller's options, even in one.
         */
        const aliasOptions =
            userPseudo === undefined
                ? {
                      ...options,
                      relativeSubselectors: false,
                      callerOptions:
                          options.callerOptions ?? copyOptions(options),
                  }
                : (options.callerOptions ?? options);
        const compileAlias =
            name === "disabled" && userPseudo === undefined
                ? followSelect
                : subselects["is"];
        return compileAlias(next, alias, aliasOptions, context);
    }

    if (
        data === null &&
        (Object.hasOwn(subselects, name) ||
            (Object.hasOwn(filters, name) && filters[name].length > 3))
    ) {
        throw new Error(`Pseudo-class :${name} requires an argument`);
    }

    if (Object.hasOwn(filters, name)) {
        return filters[name](next, options, context, data as string);
    }

    if (Object.hasOwn(pseudos, name)) {
        const pseudo = pseudos[name];
        verifyPseudoArguments(pseudo, name, data, 2);

        return (element) => pseudo(element, options, data) && next(element);
    }

    throw new Error(`Unknown pseudo-class :${name}`);
}
