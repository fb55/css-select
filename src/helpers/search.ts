/*
 * Walks store answers for the search that runs. Each call of `selectAll` or
 * `selectOne` is a search, and a `compile()`d query joins the one that runs.
 * Called outside of one, a query without callbacks or a context array keeps its
 * answers. During a search only `:has()` changes a context, and callbacks answer
 * the same for the same element.
 * `pseudos` count as callbacks only with `cacheResults: false`.
 */

/** Searches started so far. */
// oxlint-disable-next-line vitest/require-hook -- This is module state, not test setup.
let searches = 0;
/** The search that runs; calls outside any search share search 0. */
// oxlint-disable-next-line vitest/require-hook -- This is module state, not test setup.
let search = 0;

/** Start a search, returning its number. */
export function newSearch(): number {
    return ++searches;
}

/**
 * Run `run` as search `id`. The search that ran before goes on afterwards,
 * with its answers.
 * @param id - Number of the search.
 * @param run - Function that runs the search.
 */
export function inSearch<T>(id: number, run: () => T): T {
    const outer = search;
    search = id;
    try {
        return run();
    } finally {
        search = outer;
    }
}

/**
 * Whether a node can be a key of a `WeakMap`: adapters may use numbers or
 * strings as nodes.
 * @param node - Node to check.
 */
export function isObject(node: unknown): node is object {
    return typeof node === "object" && node !== null;
}

/**
 * Make a `compile()`d query join the search that runs. Outside of one, each
 * call starts a search, as the context or callbacks may have changed.
 * @param isMatch - The query.
 */
export function searchOnCall<Node>(
    isMatch: (element: Node) => boolean,
): (element: Node) => boolean {
    return (element) =>
        search === 0
            ? inSearch(newSearch(), () => isMatch(element))
            : isMatch(element);
}

/**
 * Make a function that returns the answers stored in the current search, or
 * `undefined` before the first call that stores. With `scope`, only the answers
 * for the latest `:has()` element are kept: `:has()` checks one after the other.
 * @param scope - Context nodes the answers depend on; `:has()` sets the first.
 */
export function answersOf<Value>(
    scope?: unknown[],
): (isStoring: boolean) => WeakMap<object, Value> | undefined {
    let seen = -1;
    // Weak, so that a query that lives on does not keep the document in memory.
    let last: WeakRef<object> | undefined;
    let answers: WeakMap<object, Value> | undefined;
    return (isStoring) => {
        const node = scope?.[0];
        if (seen !== search || node !== last?.deref()) {
            seen = search;
            last = isObject(node) ? new WeakRef(node) : undefined;
            answers = undefined;
        }
        if (isStoring) answers ??= new WeakMap();
        return answers;
    };
}
