/** Input types that neither `required` nor `readonly` applies to. */
const nonRequirableTypes =
    "[type=hidden i],[type=range i],[type=color i],[type=submit i],[type=image i],[type=reset i],[type=button i]";

/**
 * Only text controls can be made read-only, since for other controls (such
 * as checkboxes and buttons) there is no useful distinction between being
 * read-only and being disabled.
 *
 * A missing or invalid `type` is the Text state, so this excludes the types
 * that `readonly` does not apply to instead of listing the ones it does.
 * @see {@link https://html.spec.whatwg.org/multipage/input.html#attr-input-readonly}
 */
const textControl = `input:not(${nonRequirableTypes},[type=checkbox i],[type=radio i],[type=file i])`;

/**
 * Inputs that the `required` attribute applies to. `:optional` doesn't use
 * this, as browsers disagree on whether the excluded types are optional.
 * @see {@link https://html.spec.whatwg.org/multipage/input.html#attr-input-required}
 */
const requirableInput = `input:not(${nonRequirableTypes})`;

/**
 * Aliases are pseudos that are expressed as selectors.
 */
export const aliases: Record<string, string> = {
    // Links

    "any-link": ":is(a, area, link)[href]",
    link: ":any-link:not(:visited)",

    // Forms

    // https://html.spec.whatwg.org/multipage/scripting.html#disabled-elements
    disabled: `:is(
        :is(button, input, select, textarea, optgroup, option)[disabled],
        optgroup[disabled] > option,
        fieldset[disabled]:not(fieldset[disabled] legend:first-of-type *)
    )`,
    enabled:
        ":is(button, input, select, textarea, optgroup, option, fieldset):not(:disabled)",
    checked:
        ":is(:is(input[type=radio], input[type=checkbox])[checked], :selected)",
    required: `:is(${requirableInput}, select, textarea)[required]`,
    optional: ":is(input, select, textarea):not([required])",

    // https://html.spec.whatwg.org/multipage/semantics-other.html#selector-read-write
    "read-only": `:is([readonly], :disabled):is(textarea, ${textControl})`,
    /*
     * Editing hosts are read-write as well. An invalid `contenteditable`
     * value inherits instead of making the element a host, so only the
     * empty, `true` and `plaintext-only` states are listed.
     */
    "read-write": `:is(
        :not([readonly], :disabled):is(textarea, ${textControl}),
        :is(
            [contenteditable=""],
            [contenteditable=true i],
            [contenteditable=plaintext-only i]
        ):not(input, textarea)
    )`,

    // JQuery extensions

    /**
     * `:selected` matches option elements that have the `selected` attribute,
     * or are the first option element in a select element that does not have
     * the `multiple` attribute and does not have any option elements with the
     * `selected` attribute.
     * @see https://html.spec.whatwg.org/multipage/form-elements.html#concept-option-selectedness
     */
    selected:
        "option:is([selected], select:not([multiple]):not(:has(> option[selected])) > :first-of-type)",

    checkbox: "[type=checkbox]",
    file: "[type=file]",
    password: "[type=password]",
    radio: "[type=radio]",
    reset: "[type=reset]",
    image: "[type=image]",
    submit: "[type=submit]",

    parent: ":not(:empty)",
    header: ":is(h1, h2, h3, h4, h5, h6)",

    button: ":is(button, input[type=button])",
    input: ":is(input, textarea, select, button)",
    text: "input:is(:not([type!='']), [type=text])",
};
