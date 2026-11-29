import {bindAndroidDateInput, createDateField, getDateInputType, getDateInputValue, isDatePickerOpenKey, pasteDateValue, setDateInputValue} from "./field";
import {IDateConstraints, isDatePickerType, validateDateValue} from "./model";

const validationErrors = new WeakMap<HTMLInputElement, string>();
const composingInputs = new WeakSet<HTMLInputElement>();
const getConstraints = (input: HTMLInputElement): IDateConstraints => {
    const type = getDateInputType(input);
    if (!isDatePickerType(type)) { throw new TypeError("Invalid inline date input type"); }
    return {type, min: input.min, max: input.max, step: input.step, required: input.required,
        stepBase: input.getAttribute("value") || ""};
};

export const validateInlineDateInput = (input: HTMLInputElement, message = input.ownerDocument.defaultView.siyuan?.languages.invalid || "Invalid") => {
    const rules = getConstraints(input);
    const probe = input.ownerDocument.createElement("input");
    probe.type = rules.type;
    probe.min = rules.min;
    probe.max = rules.max;
    probe.step = rules.step;
    probe.required = rules.required;
    probe.setAttribute("value", rules.stepBase);
    const value = getDateInputValue(input);
    probe.value = value;
    const valid = !input.validity.badInput && !composingInputs.has(input) &&
        validateDateValue(value, rules) === "valid" && (!value || !!probe.value) && probe.validity.valid;
    const error = valid ? "" : probe.validationMessage || message;
    validationErrors.set(input, error);
    input.setCustomValidity(error);
    input.setAttribute("aria-invalid", String(!valid));
    return valid;
};

export const bindInlineDatePicker = (host: HTMLElement, source: HTMLInputElement | HTMLInputElement[], options: {
    languages?: Record<string, string>;
    onChange?: () => void;
} = {}) => {
    const inputs = Array.isArray(source) ? source : [source];
    const doc = host.ownerDocument;
    const view = doc.defaultView;
    const languages = options.languages || view.siyuan.languages;
    const releases: (() => void)[] = [];
    let active: HTMLInputElement;
    let field: ReturnType<typeof createDateField>;
    let renderedValue: string;
    let disposed = false;
    let writing = false;
    let observedState: string;
    const isComposing = () => inputs.some(input => composingInputs.has(input));
    const available = (input: HTMLInputElement) => input.isConnected && input.ownerDocument === doc && !input.matches(":disabled") &&
        !input.readOnly && isDatePickerType(getDateInputType(input)) && !input.closest(".fn__none, [hidden]");
    const inputState = () => JSON.stringify(inputs.map(input => [getDateInputType(input), input.min, input.max, input.step,
        input.getAttribute("value"), input.required, available(input)]));
    const validateInput = (input: HTMLInputElement) => validateInlineDateInput(input, languages.invalid);
    const select = () => {
        if (disposed || !field || !available(active) || isComposing()) { return; }
        const input = active;
        const value = field.commit();
        if (value === undefined) { return; }
        const changed = getDateInputValue(input) !== value || input.validity.badInput;
        if (changed) { setDateInputValue(input, value); }
        validateInput(input);
        renderedValue = getDateInputValue(input);
        writing = true;
        try {
            if (changed) { input.dispatchEvent(new view.Event("input", {bubbles: true})); }
            if (!disposed) { input.dispatchEvent(new view.Event("change", {bubbles: true})); }
        } finally { writing = false; }
        if (!disposed) { options.onChange?.(); }
    };
    const render = () => {
        field?.destroy();
        field = undefined;
        inputs.forEach(input => { input.dataset.datePickerActive = String(input === active); });
        if (!active || disposed || getDateInputType(active) === "time") { return; }
        renderedValue = getDateInputValue(active);
        field = createDateField(host, {...getConstraints(active), value: renderedValue,
            languages, hideFields: true, hideClear: true, onSelect: select});
        field.element.classList.add("date-picker--inline");
        if (inputs.length > 1) {
            const status = doc.createElement("div");
            status.className = "ft__smaller ft__primary";
            status.setAttribute("role", "status");
            status.textContent = active.getAttribute("aria-label") ||
                (inputs.indexOf(active) === 0 ? languages.startDate : languages.endDate);
            field.element.prepend(status);
        }
        ["pointerdown", "mousedown", "click", "dblclick", "input", "change"].forEach(name => {
            field.element.addEventListener(name, event => event.stopPropagation());
        });
        field.element.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                if (event.isComposing || event.keyCode === 229 || field.isComposing() || isComposing()) { event.stopPropagation(); return; }
                if (field.cancelMonthEdit()) { event.preventDefault(); event.stopPropagation(); }
                return;
            }
            event.stopPropagation();
        });
    };
    const activate = (input: HTMLInputElement) => {
        if (disposed || !inputs.includes(input) || !available(input) || active === input) { return; }
        active = input;
        render();
    };
    const update = () => {
        if (disposed) { return; }
        inputs.forEach(input => { if (isDatePickerType(getDateInputType(input))) { validateInput(input); } });
        if (active && !available(active)) { active = inputs.find(available); }
        observedState = inputState();
        render();
    };
    const destroy = () => {
        if (disposed) { return; }
        disposed = true;
        observer.disconnect();
        field?.destroy();
        releases.forEach(release => release());
        view.removeEventListener("pagehide", destroy);
    };
    inputs.forEach((input, index) => {
        const hadClass = input.classList.contains("date-picker-input");
        const descriptor = Object.getOwnPropertyDescriptor(input, "showPicker");
        const attributes = ["placeholder", "aria-invalid", "data-date-picker-type", "data-date-picker-active", "aria-label", "autocomplete", "spellcheck"]
            .map(name => [name, input.getAttribute(name)] as const);
        const oldError = input.validity.customError && validationErrors.get(input) !== input.validationMessage ? input.validationMessage : "";
        const timeOnly = input.type === "time";
        if (timeOnly) {
            input.type = "text";
            input.dataset.datePickerType = "time";
            input.placeholder = "HH:mm[:ss[.SSS]]";
        }
        const releaseAndroid = bindAndroidDateInput(input);
        if (inputs.length > 1 && !input.getAttribute("aria-label") && !input.labels?.length) {
            input.setAttribute("aria-label", index === 0 ? languages.startDate : languages.endDate);
        }
        const open = () => {
            activate(input);
            if (getDateInputType(input) === "time") { input.focus(); return; }
            const current = field;
            current?.focus();
            if (field !== current) { field?.focus(); }
        };
        const focus = () => activate(input);
        const key = (event: KeyboardEvent) => {
            if (event.isComposing || event.keyCode === 229 || composingInputs.has(input)) {
                if (event.key === "Enter" || event.key === "Escape") { event.stopPropagation(); }
                return;
            }
            if (event.key === "Enter") { validateInput(input); }
            if (available(input) && isDatePickerOpenKey(event) && (event.key !== "F4" || getDateInputType(input) !== "time")) {
                event.preventDefault(); event.stopPropagation(); open();
            }
        };
        const change = () => {
            if (writing || disposed || !isDatePickerType(getDateInputType(input))) { return; }
            const valid = validateInput(input);
            if (active === input && !composingInputs.has(input) && !input.validity.badInput &&
                (!releaseAndroid || valid) && getDateInputValue(input) !== renderedValue) { render(); }
            options.onChange?.();
        };
        const startComposition = () => { composingInputs.add(input); validateInput(input); };
        const endComposition = () => { composingInputs.delete(input); change(); };
        const paste = (event: ClipboardEvent) => pasteDateValue(input, event);
        input.classList.add("date-picker-input");
        input.autocomplete = "off";
        input.spellcheck = false;
        Object.defineProperty(input, "showPicker", {configurable: true, writable: true, value: open});
        input.addEventListener("focus", focus);
        input.addEventListener("keydown", key, true);
        input.addEventListener("input", change, true);
        input.addEventListener("change", change, true);
        input.addEventListener("paste", paste);
        input.addEventListener("compositionstart", startComposition);
        input.addEventListener("compositionend", endComposition);
        releases.push(() => {
            input.removeEventListener("focus", focus);
            input.removeEventListener("keydown", key, true);
            input.removeEventListener("input", change, true);
            input.removeEventListener("change", change, true);
            input.removeEventListener("paste", paste);
            input.removeEventListener("compositionstart", startComposition);
            input.removeEventListener("compositionend", endComposition);
            if (!hadClass) { input.classList.remove("date-picker-input"); }
            const wasValid = !isDatePickerType(getDateInputType(input)) || validateInput(input);
            composingInputs.delete(input);
            attributes.forEach(([name, value]) => { if (value === null) { input.removeAttribute(name); } else { input.setAttribute(name, value); } });
            if (releaseAndroid) { releaseAndroid(); }
            if (timeOnly && input.type === "text") {
                if (wasValid) {
                    const draft = input.value;
                    input.type = "time";
                    if (input.value !== draft) {
                        input.type = "text";
                        input.value = draft;
                        input.dataset.datePickerType = "time";
                    }
                } else {
                    input.dataset.datePickerType = "time";
                    input.setAttribute("aria-invalid", "true");
                }
            }
            if (wasValid || input.type !== "text") { input.setCustomValidity(oldError); }
            if (input.showPicker === open) {
                if (descriptor) { Object.defineProperty(input, "showPicker", descriptor); }
                else { delete input.showPicker; }
            }
        });
    });
    const observer = new view.MutationObserver(records => {
        if (!host.isConnected || host.ownerDocument !== doc || host.closest('[data-dialog-closing="true"]') ||
            inputs.every(input => !input.isConnected || input.ownerDocument !== doc)) { destroy(); return; }
        if (active && !available(active) || records.some(record => record.type === "attributes" &&
            inputs.some(input => record.target === input || (record.target as Element).contains(input)))) {
            // 菜单分组、标题等样式变化不改变输入语义，不能因此重建日历。
            if (inputState() !== observedState) { update(); }
        }
    });
    observer.observe(doc.documentElement, {childList: true, subtree: true, attributes: true,
        attributeFilter: ["data-dialog-closing", "disabled", "readonly", "type", "min", "max", "step", "required", "class", "hidden"]});
    view.addEventListener("pagehide", destroy, {once: true});
    update();
    if (inputs.includes(doc.activeElement as HTMLInputElement)) { activate(doc.activeElement as HTMLInputElement); }
    return {activate, update, destroy,
        isActive: (input?: HTMLInputElement) => !disposed && (!input || active === input) &&
            (doc.activeElement === active || !!field?.element.contains(doc.activeElement)),
        validate: () => !disposed && !inputs.some(input => available(input) && !validateInput(input)) &&
            (!field || !field.isComposing()),
    };
};
