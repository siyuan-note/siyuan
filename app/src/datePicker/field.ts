import {addDays, addMonths, candidateForDay, dateToDays, daysToDate, formatDate, ICivilDate,
    IDateConstraints, isDatePickerType, localToday, normalizeTimeDraft, parseDate, TDatePickerType, validateDateValue, weekday} from "./model";
import {createYearInputController} from "./yearInput";

export const isDatePickerOpenKey = (event: KeyboardEvent) =>
    event.key === " " || event.key === "F4" || event.altKey && event.key === "ArrowDown";

type TCalendarInputType = Exclude<TDatePickerType, "time">;
const androidEditors = new WeakMap<HTMLInputElement, {
    type: () => TCalendarInputType;
    read: () => string;
    write: (value: string, type?: TCalendarInputType) => void;
}>();

export const getDateInputType = (input: HTMLInputElement) =>
    androidEditors.get(input)?.type() ?? (isDatePickerType(input.type) ? input.type : input.dataset.datePickerType);

export const getDateInputValue = (input: HTMLInputElement) => androidEditors.get(input)?.read() ?? input.value;

export const setDateInputValue = (input: HTMLInputElement, value: string, type?: TCalendarInputType) => {
    const editor = androidEditors.get(input);
    if (editor) {
        editor.write(value, type);
    } else {
        if (type) { input.type = type; }
        input.value = value;
    }
};

const getAndroidDateOrder = (input: HTMLInputElement) => {
    const parts = ["year", "month", "day"];
    try {
        return new Intl.DateTimeFormat(input.lang || input.ownerDocument.documentElement.lang || undefined, {
            calendar: "gregory", year: "numeric", month: "2-digit", day: "2-digit",
        }).formatToParts(0).map(part => parts.indexOf(part.type)).filter(index => index >= 0);
    } catch {
        return [0, 1, 2];
    }
};

export const bindAndroidDateInput = (input: HTMLInputElement) => {
    const doc = input.ownerDocument;
    const view = doc.defaultView;
    const declaredType = getDateInputType(input);
    // Android WebView 的原生日期控件在触摸时会打开系统选择器。
    if (!doc.body?.classList.contains("body--android") || declaredType !== "date" && declaredType !== "datetime-local") { return; }
    let type: TCalendarInputType = declaredType;
    const order = getAndroidDateOrder(input);
    const placeholders = ["YYYY", "MM", "DD", "HH", "mm", "ss", "SSS"];
    const limits = [275760, 12, 31, 23, 59, 59, 999];
    const attributes = ["inputmode", "dir", "placeholder", "data-date-picker-type"].map(name => [name, input.getAttribute(name)] as const);
    let parts: string[] = [];
    let segments: number[] = [];
    let ranges: {start: number; end: number}[] = [];
    let shown = "";
    let active = 0;
    let digits = "";
    let finished = false;
    let edited = false;
    const separator = (position: number) => ["", "-", "-", " ", ":", ":", "."][position];
    const padded = (part: number) => parts[part] ? parts[part].padStart(placeholders[part].length, "0") : "";
    const reset = () => { digits = ""; finished = false; };
    const canonical = () => {
        if (!parts.some(Boolean)) { return ""; }
        const date = [0, 1, 2].map(padded).join("-");
        const time = `${padded(3)}:${padded(4)}` + (parts[5] || parts[6] ? ":" + (padded(5) || "00") : "") +
            (parts[6] ? "." + padded(6) : "");
        return type === "date" ? date : date + "T" + time;
    };
    const read = () => input.value === shown ? canonical() : input.value.replace(" ", "T");
    const select = () => {
        if (input.type === "text" && doc.activeElement === input && ranges[active]) {
            input.setSelectionRange(ranges[active].start, ranges[active].end);
        }
    };
    const render = () => {
        let end = 0;
        ranges = [];
        const display = segments.map((part, position) => {
            const prefix = separator(position);
            const text = padded(part) || placeholders[part];
            const start = end + prefix.length;
            end = start + text.length;
            ranges.push({start, end});
            return prefix + text;
        }).join("");
        shown = parts.some(Boolean) || doc.activeElement === input ? display : "";
        if (input.value !== shown) { input.value = shown; }
        select();
    };
    const write = (value: string, nextType = type) => {
        if (type === nextType && value === read() && input.value === shown && segments.length) { return; }
        type = nextType;
        const match = /^(\d*)-(\d*)-(\d*)(?:[T ](\d*):(\d*)(?::(\d*)(?:\.(\d*))?)?)?$/.exec(value);
        parts = placeholders.map((_, index) => match?.[index + 1] || "");
        if (parts[6]) { parts[6] = parts[6].padEnd(3, "0"); }
        const step = Number(input.step);
        const timeLength = parts[6] || step > 0 && step % 1 ? 4 : parts[5] || step > 0 && step % 60 ? 3 : 2;
        segments = type === "date" ? order : [...order, ...[3, 4, 5, 6].slice(0, timeLength)];
        input.placeholder = segments.map((part, position) => separator(position) + placeholders[part]).join("");
        active = Math.min(active, segments.length - 1);
        reset();
        edited = false;
        render();
        if (!match && value) { input.value = value; }
    };
    const edit = (data: string, deleting: boolean) => {
        if (input.readOnly || input.matches(":disabled")) { return false; }
        const text = (data || "").normalize("NFKC").trim();
        if (!deleting && !/^\d+$/.test(text)) { return false; }
        const before = canonical();
        if (input.selectionStart === 0 && input.selectionEnd === shown.length) {
            parts.fill("");
            active = 0;
            reset();
        }
        if (deleting) {
            if (!parts[segments[active]] && active > 0) { active--; }
            parts[segments[active]] = "";
            reset();
        } else {
            for (const digit of text) {
                if (finished) { break; }
                const part = segments[active];
                const width = Math.max(placeholders[part].length, part === 0 ? parts[part].length : 0);
                digits = digits.length === width ? digit : digits + digit;
                parts[part] = digits;
                if (digits.length === width || Number(digits) * 10 > limits[part]) {
                    if (active === segments.length - 1) { finished = true; }
                    else { active++; reset(); }
                }
            }
        }
        render();
        const changed = before !== canonical();
        edited ||= changed;
        return changed;
    };
    const emit = (inputType: string, data?: string) => {
        input.dispatchEvent(new view.InputEvent("input", {bubbles: true, inputType, data}));
    };
    const onBeforeInput = (event: InputEvent) => {
        if (!event.cancelable || event.isComposing) { return; }
        const deleting = event.inputType.startsWith("delete");
        if (!deleting && !event.inputType.startsWith("insert")) { return; }
        event.preventDefault();
        if (edit(event.data, deleting)) { emit(event.inputType, event.data); }
    };
    const onInput = (event: InputEvent) => {
        if (input.value === shown || event.isComposing) { return; }
        if (!edit(event.data, event.inputType?.startsWith("delete"))) { render(); }
    };
    const onCompositionEnd = (event: CompositionEvent) => {
        render();
        if (edit(event.data, false)) { emit("insertText", event.data); }
    };
    const onFocus = () => { active = 0; reset(); render(); };
    const onBlur = () => {
        render();
        if (edited) {
            edited = false;
            input.dispatchEvent(new view.Event("change", {bubbles: true}));
        }
    };
    const onClick = () => {
        const index = ranges.findIndex(range => input.selectionStart <= range.end);
        if (index >= 0) { active = index; reset(); select(); }
    };
    const onKey = (event: KeyboardEvent) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || event.keyCode === 229) { return; }
        const offset = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
        if (!offset) { return; }
        active = Math.max(0, Math.min(segments.length - 1, active + offset));
        event.preventDefault();
        reset();
        select();
    };
    const listeners = {beforeinput: onBeforeInput, input: onInput, compositionend: onCompositionEnd, focus: onFocus, blur: onBlur, click: onClick, keydown: onKey};
    const initial = input.value;
    input.type = "text";
    input.inputMode = "numeric";
    input.dir = "ltr";
    write(initial);
    androidEditors.set(input, {type: () => type, read, write});
    Object.entries(listeners).forEach(([name, listener]) => input.addEventListener(name, listener, true));
    return () => {
        const value = read();
        Object.entries(listeners).forEach(([name, listener]) => input.removeEventListener(name, listener, true));
        androidEditors.delete(input);
        attributes.forEach(([name, value]) => { if (value === null) { input.removeAttribute(name); } else { input.setAttribute(name, value); } });
        if (validateDateValue(value, {type, step: "any"}) === "valid") { input.type = type; }
        else { input.dataset.datePickerType = type; }
        input.value = value;
    };
};

export const pasteDateValue = (input: HTMLInputElement, event: ClipboardEvent) => {
    const type = getDateInputType(input);
    if ((type !== "date" && type !== "datetime-local") || input.readOnly || input.matches(":disabled")) { return; }
    event.preventDefault();
    event.stopPropagation();
    const text = event.clipboardData?.getData("text/plain").trim();
    if (!text) { return; }
    const [date, time, ...extra] = text.split(/[T \t]+/);
    if (extra.length || time === "" || time && type === "date") { return; }
    const separated = /^(\d{4,})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(date);
    const parts = separated ? [separated[1], separated[3], separated[4]] :
        (/^(\d{4,})年(\d{1,2})月(\d{1,2})日$/.exec(date) || /^(\d{4})(\d{2})(\d{2})$/.exec(date))?.slice(1);
    const dayFirst = !parts && /^(\d{1,2})\.(\d{1,2})\.(\d{4,})$/.exec(date);
    if (!parts && !dayFirst) { return; }
    const [year, month, day] = parts ?? dayFirst.slice(1).reverse();
    const normalizedDate = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    const probe = input.ownerDocument.createElement("input");
    const previous = getDateInputValue(input);
    probe.type = type;
    probe.value = type === "date" ? normalizedDate :
        `${normalizedDate}T${time?.replace(/^(\d):/, "0$1:") || previous.split("T")[1] || ""}`;
    if (!probe.value || (probe.value === previous && !time)) { return; }
    setDateInputValue(input, probe.value);
    const view = input.ownerDocument.defaultView;
    input.dispatchEvent(new view.InputEvent("input", {bubbles: true, inputType: "insertFromPaste", data: text}));
    if (input.isConnected) { input.dispatchEvent(new view.Event("change", {bubbles: true})); }
};

export const createDateField = (host: HTMLElement, options: IDateConstraints & {
    value: string;
    locale?: string;
    initialBadInput?: boolean;
    languages: Record<string, string>;
    onStateChange?: () => void;
    onSelect?: () => void;
    hideFields?: boolean;
    hideClear?: boolean;
}) => {
    const doc = host.ownerDocument;
    const lang = options.languages;
    const touch = doc.getElementById("sidebar") ? "--touch" : "";
    let disposed = false;
    let badInput = !!options.initialBadInput;
    let locale: string;
    try { locale = new Intl.Locale(options.locale || doc.documentElement.lang || doc.defaultView.navigator.language).toString(); }
    catch { locale = "en"; }
    const localeInfo = new Intl.Locale(locale);
    const weekStart = 1;
    const monthFormatter = new Intl.DateTimeFormat(locale, {month: "long", calendar: "gregory", timeZone: "UTC"});
    const weekdayFormatter = new Intl.DateTimeFormat(locale, {weekday: "short", timeZone: "UTC"});
    const narrowWeekdayFormatter = new Intl.DateTimeFormat(locale, {weekday: "narrow", timeZone: "UTC"});
    const fullWeekdayFormatter = new Intl.DateTimeFormat(locale, {weekday: "long", timeZone: "UTC"});
    const dateFormatter = new Intl.DateTimeFormat(locale, {dateStyle: "full", calendar: "gregory", timeZone: "UTC"});
    const headingFormatter = new Intl.DateTimeFormat(locale, {month: "long", year: "numeric", calendar: "gregory", timeZone: "UTC"});
    const numberFormatter = new Intl.NumberFormat(locale, {useGrouping: false});
    const labelDate = (date: ICivilDate) => {
        const time = dateToDays(date) * 86400000;
        return Math.abs(time) <= 8640000000000000 ? dateFormatter.format(time) : formatDate(date);
    };
    const root = doc.createElement("div");
    root.className = "date-picker";
    if (Array.from({length: 7}, (_, day) => weekdayFormatter.format(Date.UTC(2024, 0, 7 + day)))
        .some(label => Array.from(label).length > 3)) {
        root.classList.add("date-picker--narrow-weekdays");
    }
    const fields = doc.createElement("div");
    fields.className = "date-picker__fields";
    let composing = false;
    const error = doc.createElement("div");
    error.className = "ft__error";
    error.id = "date-picker-error-" + Math.random().toString(36).substring(2);
    error.setAttribute("role", "status");
    const isTimeOnly = options.type === "time";
    const wrapper = doc.createElement("label");
    wrapper.className = "date-picker__field" + (options.type === "date" ? " date-picker__field--date-only" : "");
    const label = doc.createElement("span");
    label.textContent = isTimeOnly ? lang.datePickerTime : lang.date;
    const input = doc.createElement("input");
    input.type = isTimeOnly ? "text" : options.type;
    input.className = "b3-text-field date-picker-input" + (touch ? " b3-text-field" + touch : "");
    input.dir = "ltr";
    input.lang = locale;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("aria-describedby", error.id);
    if (isTimeOnly) { input.placeholder = "HH:mm[:ss[.SSS]]"; }
    wrapper.append(label, input);
    fields.append(wrapper);
    input.value = options.value;
    input.step = options.step || "";
    const releaseAndroid = !options.hideFields && bindAndroidDateInput(input);
    const probe = isTimeOnly || releaseAndroid ? doc.createElement("input") : input;
    probe.type = options.type;
    probe.min = options.min || "";
    probe.max = options.max || "";
    probe.step = options.step || "";
    probe.required = !!options.required;
    probe.setAttribute("value", options.stepBase || "");
    const readValue = () => isTimeOnly ? normalizeTimeDraft(input.value) : getDateInputValue(input);
    const validate = () => {
        const value = readValue();
        if (probe !== input) { probe.value = value; }
        return !disposed && !badInput && !composing && !yearInput.isComposing() && validateDateValue(value, options) === "valid" &&
            (value === "" || probe.value !== "") && probe.validity.valid;
    };
    const notify = (showError = false) => {
        const valid = validate();
        if (showError || error.textContent) {
            error.textContent = valid ? "" : probe.validationMessage || lang.invalid;
        }
        input.setAttribute("aria-invalid", String(!valid));
        options.onStateChange?.();
    };
    let focusDate = parseDate(options.value.split("T")[0]) || localToday();
    const minDate = parseDate((options.min || "").split(/[T ]/)[0]);
    const maxDate = parseDate((options.max || "").split(/[T ]/)[0]);
    if (minDate && dateToDays(focusDate) < dateToDays(minDate)) { focusDate = minDate; }
    if (maxDate && dateToDays(focusDate) > dateToDays(maxDate)) { focusDate = maxDate; }
    let month = {...focusDate, day: 1};
    let settledMonth = {...month};
    const toolbar = doc.createElement("div");
    toolbar.className = "date-picker__navigation";
    const makeButton = (label: string, className = "b3-button b3-button--cancel") => {
        const button = doc.createElement("button");
        button.type = "button";
        button.className = className;
        button.textContent = label;
        return button;
    };
    const previous = makeButton(lang.previous, "block__icon block__icon--show");
    previous.setAttribute("aria-label", lang.previous);
    previous.innerHTML = '<svg><use xlink:href="#iconLeft"></use></svg>';
    const next = makeButton(lang.next, "block__icon block__icon--show");
    next.setAttribute("aria-label", lang.next);
    next.innerHTML = '<svg><use xlink:href="#iconRight"></use></svg>';
    const monthToggle = makeButton("");
    monthToggle.classList.add("date-picker__month-toggle");
    monthToggle.setAttribute("aria-expanded", "false");
    const monthEditor = doc.createElement("div");
    monthEditor.className = "date-picker__month-editor fn__none";
    monthEditor.id = "date-picker-month-" + Math.random().toString(36).substring(2);
    monthToggle.setAttribute("aria-controls", monthEditor.id);
    const months = doc.createElement("select");
    months.className = "b3-select" + (touch ? " b3-select" + touch : "");
    months.setAttribute("aria-label", lang.month);
    for (let i = 0; i < 12; i++) {
        const option = doc.createElement("option");
        option.value = String(i + 1);
        option.textContent = monthFormatter.format(Date.UTC(2024, i, 1));
        months.append(option);
    }
    const year = doc.createElement("input");
    year.className = "b3-text-field" + (touch ? " b3-text-field" + touch : "");
    year.setAttribute("aria-label", lang.year);
    const yearInput = createYearInputController(year, () => settledMonth.year);
    const updateMonthOptions = () => {
        const draft = Number(year.value);
        const lastYear = !yearInput.isComposing() && /^[0-9]+$/.test(year.value) &&
            Number.isInteger(draft) && draft >= 1 && draft <= 275760 ? draft === 275760 : month.year === 275760;
        Array.from(months.options).forEach(option => { option.disabled = lastYear && Number(option.value) > 9; });
    };
    year.addEventListener("input", () => { updateMonthOptions(); previewYear(); });
    year.addEventListener("compositionstart", () => notify());
    year.addEventListener("compositionend", () => { updateMonthOptions(); previewYear(); notify(); });
    monthEditor.append(months, year);
    toolbar.append(monthToggle, previous, next);
    const calendar = doc.createElement("table");
    calendar.className = "date-picker__calendar";
    calendar.dir = "ltr";
    calendar.setAttribute("role", "grid");
    const caption = doc.createElement("caption");
    caption.className = "date-picker__heading";
    caption.setAttribute("aria-live", "polite");
    calendar.append(caption);
    const heading = calendar.createTHead().insertRow();
    for (let i = 0; i < 7; i++) {
        const cell = doc.createElement("th");
        cell.className = "ft__on-surface ft__smaller";
        cell.scope = "col";
        const day = Date.UTC(2024, 0, 7 + (weekStart + i) % 7);
        cell.setAttribute("aria-label", fullWeekdayFormatter.format(day));
        cell.title = fullWeekdayFormatter.format(day);
        const short = doc.createElement("span");
        short.className = "date-picker__weekday-short";
        short.textContent = localeInfo.language === "zh" ? narrowWeekdayFormatter.format(day) : weekdayFormatter.format(day);
        short.setAttribute("aria-hidden", "true");
        const narrow = doc.createElement("span");
        narrow.className = "date-picker__weekday-narrow";
        narrow.textContent = narrowWeekdayFormatter.format(day);
        narrow.setAttribute("aria-hidden", "true");
        cell.append(short, narrow);
        heading.append(cell);
    }
    const body = calendar.createTBody();
    const candidate = (date: ICivilDate) => candidateForDay(date, options, readValue().split("T")[1] || "00:00");
    const selectDay = (date: ICivilDate) => {
        if (disposed || composing || yearInput.isComposing()) { return; }
        const value = candidate(date);
        if (value === undefined) { return; }
        badInput = false;
        setDateInputValue(input, value);
        focusDate = date;
        month = {...date, day: 1};
        render(true);
        notify();
        options.onSelect?.();
    };
    const render = (focus = false, preserveYearDraft = false) => {
        if (isTimeOnly || disposed) { return; }
        months.value = String(month.month);
        if (!preserveYearDraft) {
            settledMonth = {...month};
            yearInput.setValue(month.year);
        }
        caption.textContent = headingFormatter.format(dateToDays(month) * 86400000);
        monthToggle.textContent = caption.textContent;
        monthToggle.title = caption.textContent;
        updateMonthOptions();
        const rtl = doc.defaultView.getComputedStyle(root).direction === "rtl";
        previous.querySelector("use").setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", rtl ? "#iconRight" : "#iconLeft");
        next.querySelector("use").setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", rtl ? "#iconLeft" : "#iconRight");
        calendar.setAttribute("aria-label", caption.textContent);
        previous.disabled = month.year === 1 && month.month === 1;
        next.disabled = month.year === 275760 && month.month >= 9;
        const start = dateToDays(month) - ((weekday(month) - weekStart + 7) % 7);
        const selectedDate = parseDate(readValue().split("T")[0]);
        const selectedValue = selectedDate && formatDate(selectedDate);
        body.replaceChildren();
        let tabStop: HTMLButtonElement;
        let fallback: HTMLButtonElement;
        for (let row = 0; row < 6; row++) {
            const tr = body.insertRow();
            for (let col = 0; col < 7; col++) {
                const cell = tr.insertCell();
                const serial = start + row * 7 + col;
                if (serial < dateToDays({year: 1, month: 1, day: 1}) || serial > dateToDays({year: 275760, month: 9, day: 13})) { continue; }
                const date = daysToDate(serial);
                const value = formatDate(date);
                const selected = value === selectedValue;
                const today = value === formatDate(localToday());
                cell.setAttribute("aria-selected", String(selected));
                const button = makeButton(numberFormatter.format(date.day), "b3-button" + (selected ? "" : today ? " b3-button--outline" : " b3-button--cancel") +
                    (date.month !== month.month ? " ft__secondary" : ""));
                button.dataset.date = value;
                button.setAttribute("aria-label", labelDate(date));
                if (today) { button.setAttribute("aria-current", "date"); }
                button.setAttribute("aria-disabled", String(candidate(date) === undefined));
                button.tabIndex = -1;
                if (value === formatDate(focusDate)) { tabStop = button; }
                if (!fallback || selected) { fallback = button; }
                button.addEventListener("click", () => selectDay(date));
                button.addEventListener("keydown", event => {
                    if (yearInput.isComposing() || composing) { return; }
                    let target: ICivilDate;
                    if (event.key === "ArrowLeft") { target = addDays(date, -1); }
                    else if (event.key === "ArrowRight") { target = addDays(date, 1); }
                    else if (event.key === "ArrowUp") { target = addDays(date, -7); }
                    else if (event.key === "ArrowDown") { target = addDays(date, 7); }
                    else if (event.key === "Home") { target = addDays(date, -((weekday(date) - weekStart + 7) % 7)); }
                    else if (event.key === "End") { target = addDays(date, 6 - ((weekday(date) - weekStart + 7) % 7)); }
                    else if (event.key === "PageUp") { target = addMonths(date, event.shiftKey ? -12 : -1); }
                    else if (event.key === "PageDown") { target = addMonths(date, event.shiftKey ? 12 : 1); }
                    if (!target) { return; }
                    event.preventDefault();
                    event.stopPropagation();
                    focusDate = target;
                    month = {...target, day: 1};
                    render(true);
                });
                cell.append(button);
            }
        }
        const target = tabStop || fallback;
        if (target) {
            target.tabIndex = 0;
            if (focus) { target.focus({preventScroll: true}); }
        } else if (focus) { months.focus({preventScroll: true}); }
    };
    const previewYear = () => {
        if (yearInput.isComposing()) { return; }
        const draft = Number(year.value);
        const valid = /^[0-9]+$/.test(year.value) && Number.isInteger(draft) && draft >= 1 && draft <= 275760;
        const preview = valid ? {year: draft, month: draft === 275760 ? Math.min(9, settledMonth.month) : settledMonth.month, day: 1} :
            {...settledMonth};
        if (month.year === preview.year && month.month === preview.month) { return; }
        month = preview;
        focusDate = month;
        render(false, true);
    };
    previous.addEventListener("click", () => {
        if (yearInput.isComposing()) { return; }
        navigate();
        month = addMonths(month, -1); focusDate = month; render();
    });
    next.addEventListener("click", () => {
        if (yearInput.isComposing()) { return; }
        navigate();
        month = addMonths(month, 1); focusDate = month; render();
    });
    const navigate = () => {
        if (yearInput.isComposing()) { return; }
        const nextYear = yearInput.commit();
        if (nextYear === undefined) {
            if (month.year !== settledMonth.year || month.month !== settledMonth.month) { month = {...settledMonth}; render(); }
            months.value = String(month.month);
            return;
        }
        const nextMonth = nextYear === 275760 ? Math.min(9, Number(months.value)) : Number(months.value);
        months.value = String(nextMonth);
        settledMonth = {year: nextYear, month: nextMonth, day: 1};
        if (month.year === nextYear && month.month === nextMonth) { return; }
        month = {year: nextYear, month: nextMonth, day: 1};
        focusDate = month;
        render();
    };
    months.addEventListener("change", navigate);
    months.addEventListener("pointerdown", navigate);
    year.addEventListener("change", navigate);
    year.addEventListener("blur", navigate);
    const closeMonthEditor = (focus = false) => {
        if (yearInput.isComposing()) { return; }
        navigate();
        monthEditor.classList.add("fn__none");
        monthToggle.setAttribute("aria-expanded", "false");
        if (focus) { monthToggle.focus({preventScroll: true}); }
    };
    const cancelMonthEdit = () => {
        if (yearInput.isComposing() || monthToggle.getAttribute("aria-expanded") !== "true") { return false; }
        month = {...settledMonth};
        render();
        monthEditor.classList.add("fn__none");
        monthToggle.setAttribute("aria-expanded", "false");
        monthToggle.focus({preventScroll: true});
        return true;
    };
    monthToggle.addEventListener("click", () => {
        if (monthToggle.getAttribute("aria-expanded") === "true") { closeMonthEditor(true); return; }
        monthEditor.classList.remove("fn__none");
        monthToggle.setAttribute("aria-expanded", "true");
        year.focus({preventScroll: true});
        year.select();
    });
    monthEditor.addEventListener("focusout", event => {
        const next = event.relatedTarget as Element;
        if (next && !monthEditor.contains(next) && next !== monthToggle &&
            !next.closest(".b3-menu")) { closeMonthEditor(); }
    });
    root.addEventListener("pointerdown", event => {
        // 按钮完成点击后再转移焦点，避免失焦收起编辑区使鼠标落到另一行日期。
        if (monthEditor.contains(doc.activeElement) && (event.target as Element).closest("button")) { event.preventDefault(); }
    });
    year.addEventListener("keydown", event => {
        if (event.key === "Enter" && !yearInput.isComposing() && !event.isComposing && event.keyCode !== 229) {
            event.preventDefault(); event.stopPropagation();
            closeMonthEditor(true);
        }
    });
    input.addEventListener("paste", event => pasteDateValue(input, event));
    input.addEventListener("keydown", event => {
        if (!isTimeOnly && !event.isComposing && event.keyCode !== 229 && isDatePickerOpenKey(event)) {
            event.preventDefault();
            event.stopPropagation();
            focusTarget().focus({preventScroll: true});
        }
    });
    const updateDraft = () => {
        if (composing) { return; }
        badInput = false;
        const value = readValue();
        const date = !isTimeOnly && parseDate(value.split("T")[0]);
        if (date || !value) {
            if (date) { focusDate = date; month = {...date, day: 1}; }
            render();
        }
        notify(true);
    };
    input.addEventListener("input", updateDraft);
    input.addEventListener("compositionstart", () => { composing = true; notify(); });
    input.addEventListener("compositionend", () => { composing = false; updateDraft(); });
    input.addEventListener("blur", () => {
        if (!isTimeOnly || disposed || composing) { return; }
        input.value = normalizeTimeDraft(input.value);
        notify();
    });
    const shortcuts = doc.createElement("div");
    shortcuts.className = "date-picker__shortcuts";
    const today = makeButton(lang.calendarToday);
    today.disabled = isTimeOnly || candidate(localToday()) === undefined;
    today.addEventListener("click", () => selectDay(localToday()));
    const clear = makeButton(lang.clear);
    clear.disabled = !!options.required;
    clear.addEventListener("click", () => {
        if (composing || disposed || yearInput.isComposing()) { return; }
        badInput = false;
        setDateInputValue(input, ""); render(); notify();
        clear.focus({preventScroll: true});
        options.onSelect?.();
    });
    if (!isTimeOnly) { toolbar.insertBefore(today, previous); }
    shortcuts.append(clear);
    if (!options.hideFields) { root.append(fields); }
    if (!isTimeOnly) { root.append(toolbar, monthEditor, calendar); }
    if (!options.hideClear) { root.append(shortcuts); }
    root.append(error);
    host.append(root);
    render();
    notify();
    const focusTarget = () => calendar.querySelector<HTMLButtonElement>('button[tabindex="0"]') || input;
    return {
        element: root,
        clearButton: clear,
        cancelMonthEdit,
        isComposing: () => composing || yearInput.isComposing(),
        validate,
        commit: (): string | undefined => {
            if (yearInput.isComposing()) { return; }
            if (!validate()) { notify(true); input.focus(); return; }
            if (isTimeOnly) { input.value = normalizeTimeDraft(input.value); }
            return probe.value;
        },
        focusTarget,
        focus: () => focusTarget().focus({preventScroll: true}),
        destroy: () => { disposed = true; yearInput.destroy(); if (releaseAndroid) { releaseAndroid(); } root.remove(); },
    };
};
