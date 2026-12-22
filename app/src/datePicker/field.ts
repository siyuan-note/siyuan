import {addDays, addMonths, candidateForDay, dateToDays, daysInMonth, daysToDate, formatDate, getDateInputLayout, ICivilDate,
    IDateConstraints, localToday, normalizeTimeDraft, parseDate, parsePastedDateTime, parsePastedTime, TDateInputFormat, validateDateValue, weekday} from "./model";
import {createYearInputController} from "./yearInput";

const compactTimeDrafts = new WeakMap<HTMLInputElement, {draft: string; value: string}>();
const segmentDrafts = new WeakMap<HTMLInputElement, {display: string; draft: string}>();
const segmentFocus = new WeakMap<HTMLInputElement, (last: boolean) => void>();

const currentSegmentDraft = (input: HTMLInputElement) => {
    const state = segmentDrafts.get(input);
    return state?.display === input.value ? state : undefined;
};

export const getDateInputDraft = (input: HTMLInputElement) => currentSegmentDraft(input)?.draft ?? input.value;

export const setDateInputDraft = (input: HTMLInputElement, value: string) => {
    segmentDrafts.delete(input);
    compactTimeDrafts.delete(input);
    input.value = value;
};

export const getTimeInputValue = (input: HTMLInputElement) => {
    const compact = compactTimeDrafts.get(input);
    const segment = currentSegmentDraft(input);
    const draft = segment?.draft ?? input.value;
    if (compact?.draft === draft) { return compact.value; }
    // 时和分都有数字时，按界面补零后的值校验和提交，保留原始分段供下一次按键续输。
    if (segment && /^\d{1,2}:\d{1,2}(?:$|:)/.test(draft)) { return segment.display; }
    return normalizeTimeDraft(draft);
};

export const commitTimeInput = (input: HTMLInputElement) => {
    const value = getTimeInputValue(input);
    if (value !== getDateInputDraft(input)) { setDateInputDraft(input, value); }
};

const validPastedValue = (value: string, options: IDateConstraints) => {
    if (!value) { return; }
    const validity = validateDateValue(value, options);
    if (validity === "valid") { return value; }
    // 整分钟控件先校验完整时间，仅在步长不匹配时舍去秒，避免截断后接受非法时间。
    if (validity === "step" && (!options.step || Number(options.step) === 60)) {
        const minutes = value.slice(0, value.indexOf("T") + 6);
        if (validateDateValue(minutes, options) === "valid") { return minutes; }
    }
};

export const pasteDateTime = (event: ClipboardEvent, options: IDateConstraints & {dateFormat?: TDateInputFormat},
                              input: HTMLInputElement, setValue: (value: string) => void, currentDate?: string) => {
    const text = event.clipboardData?.getData("text/plain").trim();
    if (!text || input.readOnly || input.matches(":disabled")) { return; }
    const timestamp = parsePastedDateTime(text, options.dateFormat);
    if (timestamp !== undefined) {
        event.preventDefault();
        const value = validPastedValue(timestamp, options);
        if (!value) { return; }
        setValue(value);
    } else {
        // 一两位数字仍由浏览器替换选中的分段，完整时间则覆盖整个时间框。
        if ((currentDate === undefined && options.type !== "time") || /^\d{1,2}$/.test(text)) { return; }
        event.preventDefault();
        const time = parsePastedTime(text);
        if (!time) { return; }
        // 日期尚未填完时只校验时间，不改动日期草稿。
        const prefix = currentDate && parseDate(currentDate) ? currentDate + "T" : "";
        const value = validPastedValue(prefix + time, prefix || options.type === "time" ? options : {type: "time", step: options.step});
        if (!value) { return; }
        setDateInputDraft(input, value.slice(prefix.length));
    }
    input.dispatchEvent(new input.ownerDocument.defaultView.InputEvent("input", {bubbles: true, data: text, inputType: "insertFromPaste"}));
};

export const bindDateInputFilter = (input: HTMLInputElement, time: boolean) => {
    const allowed = (text: string, prefix = input.value.slice(0, input.selectionStart)) => {
        if (time) { return /^[\d:.]*$/.test(text); }
        if (/^[\d./-]*$/.test(text)) { return true; }
        // 年月日只作为日期分隔符。输完年份自动选中月份时，前缀还带有原来的分隔符。
        if (text === "年" && /^\d{4}[-/]?$/.test(prefix)) { return true; }
        return /^\d{4}年(?:\d{1,2}(?:月(?:\d{1,2}日?)?)?)?$/.test(prefix + text);
    };
    let composition: {value: string; start: number; end: number; direction: HTMLInputElement["selectionDirection"]};
    const start = () => {
        composition = {value: input.value, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection};
    };
    const end = (event: CompositionEvent) => {
        if (!composition) { return; }
        const {value, start, end, direction} = composition;
        composition = undefined;
        // 合成输入不能在 beforeinput 中取消，结束时整体恢复原值和选区，避免截取混合文本中的数字。
        const inserted = input.value.slice(start, input.value.length - (value.length - end));
        const prefix = value.slice(0, start);
        if (input.value !== value && (!allowed(event.data || "", prefix) || !allowed(inserted, prefix))) {
            input.value = value;
            input.setSelectionRange(start, end, direction);
        }
    };
    const beforeInput = (event: InputEvent) => {
        if (event.isComposing || composition || !event.inputType.startsWith("insert")) { return; }
        const text = event.data ?? event.dataTransfer?.getData("text/plain");
        if (!text || allowed(text)) { return; }
        // 内嵌日期框也允许浏览器一次写入完整的本地日期时间，随后由宿主拆分。
        if (input.dataset.datePickerType === "datetime-local" &&
            validateDateValue(text.replace(" ", "T"), {type: "datetime-local", step: "any"}) === "valid") { return; }
        event.preventDefault();
    };
    const transfer = (event: ClipboardEvent | DragEvent) => {
        const text = ("clipboardData" in event ? event.clipboardData : event.dataTransfer)?.getData("text/plain");
        // 完整日期时间由粘贴处理器解析，此处只阻止浏览器把原始文本插入当前分段。
        if (text && !allowed(text)) { event.preventDefault(); }
    };
    input.addEventListener("compositionstart", start, true);
    input.addEventListener("compositionend", end, true);
    input.addEventListener("beforeinput", beforeInput, true);
    input.addEventListener("paste", transfer);
    input.addEventListener("drop", transfer);
    return () => {
        input.removeEventListener("compositionstart", start, true);
        input.removeEventListener("compositionend", end, true);
        input.removeEventListener("beforeinput", beforeInput, true);
        input.removeEventListener("paste", transfer);
        input.removeEventListener("drop", transfer);
    };
};

export const bindDateSegments = (input: HTMLInputElement, time: boolean, adjacentInput?: () => HTMLInputElement,
                                 layout = getDateInputLayout()) => {
    const releaseFilter = bindDateInputFilter(input, time);
    const originalInputMode = input.getAttribute("inputmode");
    input.inputMode = "numeric";
    let editing: {value: string; index: number; start: number; end: number; mode: "selected" | "replace" | "append" | "finished"; digits?: string};
    let composing = false;
    let compositionDateParts: string[];
    let pointerFocus = false;

    const labels = time ? ["HH", "mm"] : layout.labels;
    const max = time ? [23, 59] : labels.map(label => label === "YYYY" ? 9999 : label === "MM" ? 12 : 31);
    const separator = time ? ":" : layout.separator;
    const format = (parts: string[]) => parts.map((part, i) => part ? part.padStart(labels[i].length, "0") : labels[i]);
    const read = () => {
        const state = currentSegmentDraft(input);
        const value = state?.draft ?? input.value;
        let parts: string[];
        let suffix = "";
        if (time) {
            const match = /^(\d{0,2})(?::(\d{0,2})(:.*)?)?$/.exec(value);
            if (!match) { return; }
            parts = [match[1], match[2] || ""];
            suffix = match[3] || "";
        } else {
            const values = value.split(separator);
            if (values.length > labels.length || values.some((part, i) =>
                !/^\d*$/.test(part) || part.length > (i === layout.year ? 6 : 2))) { return; }
            parts = labels.map((_, i) => values[i] || "");
        }
        const shown = state ? format(parts) : parts;
        const starts = shown.map((_, i) => shown.slice(0, i).join("").length + i);
        return {parts, shown, starts, max, separator, suffix};
    };
    const hasSelection = () => editing?.value === input.value && editing.start === input.selectionStart && editing.end === input.selectionEnd;
    const partAtCursor = (starts: number[]) => hasSelection() ? editing.index :
        starts.filter(start => start <= input.selectionStart).length - 1;
    const select = (parts: string[], index: number, mode: typeof editing.mode, digits?: string) => {
        const shown = currentSegmentDraft(input) ? format(parts) : parts;
        const start = Math.min(input.value.length, shown.slice(0, index).join("").length + index);
        const end = Math.min(input.value.length, start + shown[index].length);
        input.setSelectionRange(start, end);
        editing = {value: input.value, index, start: input.selectionStart, end: input.selectionEnd, mode, digits};
    };
    const focusPart = (last: boolean) => {
        const draft = read();
        if (draft && !input.readOnly && !input.matches(":disabled")) {
            select(draft.parts, last ? draft.parts.length - 1 : 0, "selected");
        }
    };
    segmentFocus.set(input, focusPart);
    const focusAdjacent = (forwards: boolean) => {
        if (forwards === time) { return false; }
        const adjacent = adjacentInput?.();
        if (!adjacent?.isConnected || adjacent.readOnly || adjacent.matches(":disabled")) { return false; }
        adjacent.focus({preventScroll: true});
        if (adjacent.ownerDocument.activeElement !== adjacent) { return false; }
        segmentFocus.get(adjacent)?.(!forwards);
        return true;
    };
    const emit = (data?: string, inputType = "insertText") => {
        const view = input.ownerDocument.defaultView;
        input.dispatchEvent(new view.InputEvent("input", {bubbles: true, inputType, data}));
    };
    const write = (parts: string[], index: number, separator: string, suffix: string) => {
        if (!parts.some(Boolean) && !suffix) { setDateInputDraft(input, ""); return; }
        const finalPart = parts.reduce((end, part, i) => part ? Math.max(end, i) : end, index);
        const draft = parts.slice(0, finalPart + 1).join(separator) + suffix;
        const display = format(parts).join(separator) + suffix;
        input.value = display;
        segmentDrafts.set(input, {display, draft});
    };
    const editDigit = (digit: string) => {
        if (composing || input.type !== "text" || input.readOnly || input.matches(":disabled")) { return false; }
        const draft = read();
        if (!draft) { return false; }
        const {parts, shown, starts, max, separator} = draft;
        let suffix = draft.suffix;
        const stable = hasSelection();
        const replaceAll = !stable && input.selectionStart === 0 && input.selectionEnd === input.value.length;
        const index = stable ? editing.index : replaceAll ? 0 : partAtCursor(starts);
        if (replaceAll) { parts.fill(""); suffix = ""; }
        else if (!stable && input.selectionEnd !== input.selectionStart &&
            (input.selectionStart !== starts[index] || input.selectionEnd !== starts[index] + shown[index].length)) { return false; }
        else if (input.selectionStart > starts[index] + shown[index].length) { return false; }

        compactTimeDrafts.delete(input);
        const width = Math.max(labels[index].length, parts[index].length);
        const last = index === parts.length - 1;
        const adjacent = adjacentInput?.();
        const terminal = last && (time || !adjacent?.isConnected || adjacent.readOnly || adjacent.matches(":disabled"));
        const selected = stable ? editing.mode === "selected" || editing.mode === "finished" :
            !replaceAll && input.selectionStart === starts[index] && input.selectionEnd === starts[index] + shown[index].length;
        // 重新选中日或分钟时替换旧值，只有连续输入才移位。分钟可以单独输入 0。
        const replaceLast = terminal && (time || index === layout.day) && (!stable || editing.mode === "selected");
        if (terminal && selected && !replaceLast && width === 2 && parts[index].length === width) {
            const shifted = (parts[index] + digit).slice(-width);
            if (Number(shifted) > max[index]) { return true; }
            parts[index] = shifted;
            if (!time && !parseDate(layout.toISO(parts.join(separator)))) { return true; }
            write(parts, index, separator, suffix);
            select(parts, index, "finished");
            emit(digit);
            return true;
        }

        const startingTime = index === 0 && (!stable || editing.mode !== "append");
        // 仅在从空值或全选开始输入时把三位数字解析为 HMM，分段修改 22:05 时不能将 225 改为 02:25。
        const previousDigits = startingTime ? (parts[1] ? undefined : "") : stable ? editing.digits : undefined;
        const digits = time && !suffix && previousDigits !== undefined ? previousDigits + digit : undefined;
        const value = (stable && editing.mode === "append" ? parts[index] : "") + digit;
        // 从小时自动跳入分钟后仍要接收第二位，让校验能识别 60 等无效分钟。
        const padSingleDigit = !time || index === 0;
        const complete = value.length >= width || replaceLast && (time || digit !== "0") ||
            width === 2 && padSingleDigit && Number(value) * 10 > max[index];
        parts[index] = complete ? value.padStart(width, "0") : value;
        const target = complete && !last ? index + 1 : index;
        write(parts, target, separator, suffix);
        select(parts, target, !complete ? "append" : last ? "finished" : "replace", digits);
        if (!complete && digits?.length === 3) {
            const compact = normalizeTimeDraft(digits);
            if (compact !== digits) { compactTimeDrafts.set(input, {draft: getDateInputDraft(input), value: compact}); }
        }
        emit(digit);
        if (complete && last && !time && parseDate(layout.toISO(getDateInputDraft(input)))) { focusAdjacent(true); }
        return true;
    };
    const clearPart = (inputType: string) => {
        const draft = read();
        if (!draft || composing || input.readOnly || input.matches(":disabled")) { return false; }
        const {parts, shown, starts, separator, suffix} = draft;
        const index = partAtCursor(starts);
        if ((!hasSelection() && input.selectionEnd > starts[index] + shown[index].length) ||
            input.selectionStart > starts[index] + shown[index].length) { return false; }
        const changed = !!parts[index];
        parts[index] = "";
        compactTimeDrafts.delete(input);
        write(parts, index, separator, suffix);
        select(parts, index, "replace");
        if (changed) { emit(undefined, inputType); }
        return true;
    };
    const afterYear = () => !time && layout.year === 0 && hasSelection() && editing.index === 1 && editing.mode === "replace";
    const enterDateSeparator = ([year, month, day]: string[], separator: string) => {
        // 显式分隔符切回文本输入，交给宿主校验完整日期；已有的月日可继续替换。
        const prefix = year + separator;
        const remainder = separator === "年" ? month + (day ? "月" + day + "日" : "") :
            month + (day ? separator + day : "");
        setDateInputDraft(input, prefix + remainder);
        input.setSelectionRange(prefix.length, input.value.length);
        editing = undefined;
        emit(separator);
    };
    const beforeInput = (event: InputEvent) => {
        if (event.defaultPrevented || !event.cancelable || event.isComposing) { return; }
        if (event.inputType === "insertFromPaste") {
            segmentDrafts.delete(input);
            compactTimeDrafts.delete(input);
            return;
        }
        if (event.inputType === "deleteContentBackward" || event.inputType === "deleteContentForward") {
            if (clearPart(event.inputType)) { event.preventDefault(); }
            return;
        }
        if (event.inputType !== "insertText") { return; }
        if (/^[0-9]$/.test(event.data || "") && editDigit(event.data)) {
            event.preventDefault();
        } else if (afterYear() && event.data !== separator && /^[/.年]$/.test(event.data)) {
            event.preventDefault();
            enterDateSeparator(read().parts, event.data);
        } else if (hasSelection() && editing.mode === "replace" && event.data === separator) {
            editing.digits = undefined;
            event.preventDefault();
        } else if (!time && event.data === separator && hasSelection() && editing.mode === "append" &&
            editing.index < labels.length - 1 && labels[editing.index].length === 2) {
            const {parts, suffix} = read();
            const index = editing.index;
            parts[index] = parts[index].padStart(2, "0");
            write(parts, index + 1, separator, suffix);
            select(parts, index + 1, "replace");
            event.preventDefault();
            emit(separator);
        } else if (time && event.data === ":" && hasSelection() && editing.index === 1 && editing.mode === "finished") {
            // 分钟输完后仍处于选中状态，显式输入冒号从秒开始编辑。
            input.setRangeText(":", editing.end, input.value.length, "end");
            editing = undefined;
            event.preventDefault();
            emit(":");
        }
    };
    const key = (event: KeyboardEvent) => {
        const tab = event.key === "Tab";
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || composing || input.type !== "text" ||
            input.readOnly || input.matches(":disabled") || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey && !tab) { return; }
        if (!tab && !/^Arrow(Up|Down|Left|Right)$/.test(event.key)) { return; }
        const draft = read();
        if (!draft) { return; }
        const {parts, shown, starts, max, separator, suffix} = draft;
        const index = partAtCursor(starts);
        const end = starts[index] + shown[index].length;
        if (!hasSelection() && input.selectionEnd > end) { return; }
        if (tab || event.key === "ArrowLeft" || event.key === "ArrowRight") {
            const forwards = tab ? !event.shiftKey : event.key === "ArrowRight";
            const next = index + (forwards ? 1 : -1);
            if (next >= 0 && next < parts.length) {
                event.preventDefault();
                select(parts, next, "selected");
            } else if (focusAdjacent(forwards) || !tab) {
                event.preventDefault();
            }
            return;
        }
        const step = event.key === "ArrowUp" ? 1 : -1;
        compactTimeDrafts.delete(input);
        if (time) {
            parts[index] = String((Number(parts[index]) + step + max[index] + 1) % (max[index] + 1)).padStart(2, "0");
            write(parts, index, separator, suffix);
        } else {
            const date = parseDate(layout.toISO(format(parts).join(separator)));
            if (date) {
                const next = index === layout.day ? addDays(date, step) : addMonths(date, step * (index === layout.year ? 12 : 1));
                const bound = parseDate((step > 0 ? input.max : input.min).split(/[T ]/, 1)[0]);
                if (bound && step * (dateToDays(next) - dateToDays(bound)) > 0) {
                    event.preventDefault();
                    return;
                }
                setDateInputDraft(input, layout.display(formatDate(next)));
            } else {
                const year = Number(parts[layout.year]);
                const month = Number(parts[layout.month]);
                const limit = index === layout.day && year > 0 && month > 0 && month <= 12 ? daysInMonth(year, month) : max[index];
                const value = parts[index] ? Number(parts[index]) : step > 0 ? 0 : 1;
                parts[index] = String((value - 1 + step + limit) % limit + 1).padStart(labels[index].length, "0");
                write(parts, index, separator, suffix);
            }
        }
        event.preventDefault();
        select(read().parts, index, "selected");
        emit();
    };
    const focus = (event: FocusEvent) => {
        // 点击时由浏览器计算光标位置，再按点击位置选择分段。
        if (pointerFocus) { return; }
        const previous = event.relatedTarget as Node;
        const followed = !!previous && !!(input.compareDocumentPosition(previous) & Node.DOCUMENT_POSITION_FOLLOWING);
        focusPart(followed);
    };
    const click = (event: MouseEvent) => {
        pointerFocus = false;
        editing = undefined;
        if (event.detail > 1 || input.readOnly || input.matches(":disabled")) { return; }
        const draft = read();
        if (!draft) { return; }
        const {parts, shown, starts} = draft;
        const index = partAtCursor(starts);
        if (input.selectionEnd <= starts[index] + shown[index].length) { select(parts, index, "selected"); }
    };
    const reset = () => { editing = undefined; pointerFocus = false; };
    const pointerDown = () => { editing = undefined; pointerFocus = true; };
    const startComposition = () => {
        compositionDateParts = afterYear() ? read().parts : undefined;
        composing = true;
        reset();
    };
    const endComposition = (event: CompositionEvent) => {
        composing = false;
        if (compositionDateParts && /^[/.年]$/.test(event.data)) { enterDateSeparator(compositionDateParts, event.data); }
        compositionDateParts = undefined;
    };
    input.addEventListener("beforeinput", beforeInput);
    input.addEventListener("keydown", key);
    input.addEventListener("pointerdown", pointerDown);
    input.addEventListener("pointercancel", reset);
    input.addEventListener("focus", focus);
    input.addEventListener("click", click);
    input.addEventListener("blur", reset);
    input.addEventListener("compositionstart", startComposition);
    input.addEventListener("compositionend", endComposition);
    return () => {
        releaseFilter();
        input.removeEventListener("beforeinput", beforeInput);
        input.removeEventListener("keydown", key);
        input.removeEventListener("pointerdown", pointerDown);
        input.removeEventListener("pointercancel", reset);
        input.removeEventListener("focus", focus);
        input.removeEventListener("click", click);
        input.removeEventListener("blur", reset);
        input.removeEventListener("compositionstart", startComposition);
        input.removeEventListener("compositionend", endComposition);
        setDateInputDraft(input, getDateInputDraft(input));
        segmentFocus.delete(input);
        if (originalInputMode === null) { input.removeAttribute("inputmode"); }
        else { input.setAttribute("inputmode", originalInputMode); }
    };
};

export const createDateField = (host: HTMLElement, options: IDateConstraints & {
    value: string;
    locale?: string;
    dateFormat?: TDateInputFormat;
    initialBadInput?: boolean;
    languages: Record<string, string>;
    onStateChange?: () => void;
    onSelect?: () => void;
    onConfirmDay?: () => void;
    onChange?: (kind: "input" | "change" | "select" | "clear") => void;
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
    const shortMonthFormatter = new Intl.DateTimeFormat(locale, {month: "short", calendar: "gregory", timeZone: "UTC"});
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
    const composing = new Set<HTMLInputElement>();
    const error = doc.createElement("div");
    error.className = "ft__error";
    error.id = "date-picker-error-" + Math.random().toString(36).substring(2);
    error.setAttribute("role", "status");
    const createInput = (label: string, placeholder: string) => {
        const wrapper = doc.createElement("label");
        wrapper.className = "date-picker__field" + (options.type === "date" ? " date-picker__field--date-only" : "");
        const text = doc.createElement("span");
        text.textContent = label;
        const input = doc.createElement("input");
        input.type = "text";
        input.className = "b3-text-field" + (touch ? " b3-text-field" + touch : "");
        input.placeholder = placeholder;
        input.dir = "ltr";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.setAttribute("aria-describedby", error.id);
        wrapper.append(text, input);
        fields.append(wrapper);
        return input;
    };
    const layout = getDateInputLayout(options.dateFormat);
    const dateInput = options.type === "time" ? undefined : createInput(lang.date, layout.pattern);
    const readDate = () => layout.toISO(getDateInputDraft(dateInput));
    if (dateInput) {
        dateInput.min = options.min || "";
        dateInput.max = options.max || "";
    }
    const timeInput = options.type === "date" ? undefined : createInput(lang.datePickerTime, "HH:mm[:ss[.SSS]]");
    const inputs = [dateInput, timeInput].filter((input): input is HTMLInputElement => !!input);
    const releaseSegments = options.hideFields ? [] : inputs.map(input => options.type === "time" ? bindDateInputFilter(input, true) :
        bindDateSegments(input, input === timeInput, () => input === dateInput ? timeInput : dateInput, layout));
    const probe = doc.createElement("input");
    probe.type = options.type;
    probe.min = options.min || "";
    probe.max = options.max || "";
    probe.step = options.step || "";
    probe.required = !!options.required;
    probe.setAttribute("value", options.stepBase || "");
    const readValue = () => {
        if (options.type === "time") { return getTimeInputValue(timeInput); }
        const date = readDate();
        if (options.type === "date") { return date; }
        const time = getTimeInputValue(timeInput);
        return date || time ? `${date}T${time}` : "";
    };
    const setValue = (value: string) => {
        if (dateInput) { setDateInputDraft(dateInput, layout.display(value.split("T")[0])); }
        if (timeInput) { setDateInputDraft(timeInput, options.type === "time" ? value : value.split("T")[1] || ""); }
    };
    setValue(options.value);
    const validate = () => {
        const value = readValue();
        probe.value = value;
        return !disposed && !badInput && !composing.size && !yearInput.isComposing() && validateDateValue(value, options) === "valid" &&
            (value === "" || probe.value !== "") && probe.validity.valid;
    };
    const notify = (showError = false) => {
        const valid = validate();
        if (showError || error.textContent) {
            error.textContent = valid ? "" : probe.validationMessage || lang.invalid;
        }
        inputs.forEach(input => input.setAttribute("aria-invalid", String(!valid)));
        options.onStateChange?.();
    };
    let focusDate = parseDate(options.value.split("T")[0]) || localToday();
    const minDate = parseDate((options.min || "").split(/[T ]/)[0]);
    const maxDate = parseDate((options.max || "").split(/[T ]/)[0]);
    if (minDate && dateToDays(focusDate) < dateToDays(minDate)) { focusDate = minDate; }
    if (maxDate && dateToDays(focusDate) > dateToDays(maxDate)) { focusDate = maxDate; }
    let month = {...focusDate, day: 1};
    let settledMonth = {...month};
    let settledFocusDate = focusDate;
    const focusInMonth = (target: ICivilDate) => {
        const reference = parseDate(readDate()) || localToday();
        return addMonths({...target, day: reference.day}, 0);
    };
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
    const monthHeading = doc.createElement("div");
    monthHeading.className = "date-picker__month-heading";
    const monthToggle = makeButton("");
    monthToggle.classList.add("date-picker__month-toggle");
    monthToggle.setAttribute("aria-expanded", "false");
    const monthLabel = doc.createElement("span");
    monthToggle.append(monthLabel);
    const months = doc.createElement("div");
    months.className = "date-picker__months fn__none";
    months.id = "date-picker-month-" + Math.random().toString(36).substring(2);
    months.setAttribute("role", "group");
    months.setAttribute("aria-label", lang.month);
    const monthButtons = Array.from({length: 12}, (_, index) => {
        const timestamp = Date.UTC(2024, index, 1);
        const button = makeButton("");
        const label = doc.createElement("span");
        label.textContent = shortMonthFormatter.format(timestamp);
        button.append(label);
        button.title = monthFormatter.format(timestamp);
        button.setAttribute("aria-label", button.title);
        button.dataset.month = String(index + 1);
        button.addEventListener("click", () => {
            if (!yearInput.isComposing()) { closeMonthEditor("day", index + 1); }
        });
        return button;
    });
    months.append(...monthButtons);
    const focusMonthButton = (index: number) => {
        monthButtons.forEach((button, i) => { button.tabIndex = i === index ? 0 : -1; });
        monthButtons[index].focus({preventScroll: true});
    };
    months.addEventListener("keydown", event => {
        const index = monthButtons.indexOf(event.target as HTMLButtonElement);
        if (index === -1 || event.isComposing || yearInput.isComposing()) { return; }
        const rtl = doc.defaultView.getComputedStyle(months).direction === "rtl";
        const last = month.year === 275760 ? 8 : 11;
        let target: number;
        if (event.key === "ArrowLeft") { target = index + (rtl ? 1 : -1); }
        else if (event.key === "ArrowRight") { target = index + (rtl ? -1 : 1); }
        else if (event.key === "ArrowUp") { target = index - 4; }
        else if (event.key === "ArrowDown") { target = index + 4; }
        else if (event.key === "Home") { target = 0; }
        else if (event.key === "End") { target = last; }
        else { return; }
        event.preventDefault();
        event.stopPropagation();
        if (target >= 0 && target <= last) { focusMonthButton(target); }
    });
    const year = doc.createElement("input");
    year.className = "date-picker__year fn__none b3-text-field" + (touch ? " b3-text-field" + touch : "");
    year.id = months.id + "-year";
    year.setAttribute("aria-label", lang.year);
    monthToggle.setAttribute("aria-controls", `${months.id} ${year.id}`);
    const yearFirst = headingFormatter.formatToParts(0).find(part => part.type === "year" || part.type === "month")?.type === "year";
    monthHeading.append(...(yearFirst ? [year, monthToggle] : [monthToggle, year]));
    const yearInput = createYearInputController(year, () => settledMonth.year);
    year.addEventListener("focus", () => year.select());
    year.addEventListener("input", () => previewYear());
    year.addEventListener("compositionstart", () => notify());
    year.addEventListener("compositionend", () => { previewYear(); notify(); });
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
    const monthEditorOpen = () => monthToggle.getAttribute("aria-expanded") === "true";
    const insideMonthEditor = (element: Element) => element === year || months.contains(element);
    const hasMonthEditorFocus = () => monthEditorOpen() && insideMonthEditor(doc.activeElement);
    const renderMonthHeading = () => {
        monthLabel.textContent = monthEditorOpen() ? shortMonthFormatter.format(dateToDays(month) * 86400000) : caption.textContent;
        monthToggle.title = caption.textContent;
        monthToggle.setAttribute("aria-label", caption.textContent);
    };
    const setMonthEditorOpen = (open: boolean) => {
        monthToggle.setAttribute("aria-expanded", String(open));
        year.classList.toggle("fn__none", !open);
        months.classList.toggle("fn__none", !open);
        if (!open) { monthButtons.forEach(button => { button.tabIndex = -1; }); }
        renderMonthHeading();
    };
    const candidate = (date: ICivilDate) => candidateForDay(date, options, timeInput && getTimeInputValue(timeInput) || "00:00");
    const selectDay = (date: ICivilDate, confirm = false, keepMonth = false) => {
        if (disposed || composing.size || yearInput.isComposing()) { return; }
        const value = candidate(date);
        if (value === undefined) { return; }
        badInput = false;
        setValue(value);
        focusDate = date;
        if (!keepMonth) { month = {...date, day: 1}; }
        render(true);
        notify();
        options.onChange?.("select");
        if (confirm) { options.onConfirmDay(); }
        else { options.onSelect?.(); }
    };
    let lastClickedDay: string;
    const render = (focus = false, preserveYearDraft = false) => {
        if (!dateInput || disposed) { return; }
        if (!preserveYearDraft) {
            settledMonth = {...month};
            settledFocusDate = focusDate;
            yearInput.setValue(month.year);
        }
        caption.textContent = headingFormatter.format(dateToDays(month) * 86400000);
        renderMonthHeading();
        monthButtons.forEach((button, index) => {
            const selected = index + 1 === month.month;
            button.classList.toggle("b3-button--cancel", !selected);
            button.setAttribute("aria-pressed", String(selected));
            button.tabIndex = selected && monthEditorOpen() ? 0 : -1;
            button.disabled = month.year === 275760 && index >= 9;
        });
        const rtl = doc.defaultView.getComputedStyle(root).direction === "rtl";
        previous.querySelector("use").setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", rtl ? "#iconRight" : "#iconLeft");
        next.querySelector("use").setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", rtl ? "#iconLeft" : "#iconRight");
        calendar.setAttribute("aria-label", caption.textContent);
        previous.disabled = month.year === 1 && month.month === 1;
        next.disabled = month.year === 275760 && month.month >= 9;
        const start = dateToDays(month) - ((weekday(month) - weekStart + 7) % 7);
        const selectedDate = parseDate(readDate());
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
                button.addEventListener("click", event => {
                    // 首次点击会重建日期格，用浏览器的连击次数和日期识别同一天的第二击。
                    const confirm = !!options.onConfirmDay && event.detail === 2 && lastClickedDay === value;
                    lastClickedDay = event.detail === 1 ? value : undefined;
                    selectDay(date, confirm, !!options.onConfirmDay && event.detail > 0);
                });
                button.addEventListener("keydown", event => {
                    if (event.key === "Enter" && options.onConfirmDay) {
                        event.preventDefault();
                        event.stopPropagation();
                        if (!event.repeat && !event.isComposing && event.keyCode !== 229) { selectDay(date, true); }
                        return;
                    }
                    if (yearInput.isComposing() || composing.size) { return; }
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
        } else if (focus) { monthToggle.focus({preventScroll: true}); }
    };
    const previewYear = () => {
        if (yearInput.isComposing()) { return; }
        const draft = Number(year.value);
        const valid = /^[0-9]+$/.test(year.value) && Number.isInteger(draft) && draft >= 1 && draft <= 275760;
        const preview = valid ? {year: draft, month: draft === 275760 ? Math.min(9, settledMonth.month) : settledMonth.month, day: 1} :
            {...settledMonth};
        if (month.year === preview.year && month.month === preview.month) { return; }
        month = preview;
        focusDate = valid ? focusInMonth(month) : settledFocusDate;
        render(false, true);
    };
    previous.addEventListener("click", () => {
        if (yearInput.isComposing()) { return; }
        navigate();
        month = addMonths(month, -1); focusDate = focusInMonth(month); render();
    });
    next.addEventListener("click", () => {
        if (yearInput.isComposing()) { return; }
        navigate();
        month = addMonths(month, 1); focusDate = focusInMonth(month); render();
    });
    const navigate = (selectedMonth?: number) => {
        if (yearInput.isComposing()) { return; }
        const committedYear = yearInput.commit();
        const nextYear = committedYear ?? settledMonth.year;
        const requestedMonth = selectedMonth ?? (committedYear === undefined ? settledMonth.month : month.month);
        const nextMonth = nextYear === 275760 ? Math.min(9, requestedMonth) : requestedMonth;
        const target = {year: nextYear, month: nextMonth, day: 1};
        if (month.year === nextYear && month.month === nextMonth && selectedMonth === undefined) {
            settledMonth = target;
            settledFocusDate = focusDate;
            return;
        }
        month = target;
        focusDate = committedYear === undefined && selectedMonth === undefined ? settledFocusDate : focusInMonth(target);
        render();
    };
    year.addEventListener("change", () => navigate());
    year.addEventListener("blur", () => navigate());
    const closeMonthEditor = (focus?: "title" | "day", selectedMonth?: number) => {
        if (yearInput.isComposing()) { return; }
        navigate(selectedMonth);
        setMonthEditorOpen(false);
        if (focus === "title") { monthToggle.focus({preventScroll: true}); }
        if (focus === "day") { focusTarget().focus({preventScroll: true}); }
    };
    const cancelMonthEdit = () => {
        if (yearInput.isComposing() || !monthEditorOpen()) { return false; }
        month = {...settledMonth};
        focusDate = settledFocusDate;
        render();
        setMonthEditorOpen(false);
        monthToggle.focus({preventScroll: true});
        return true;
    };
    monthToggle.addEventListener("click", () => {
        if (monthEditorOpen()) { closeMonthEditor("title"); return; }
        setMonthEditorOpen(true);
        focusMonthButton(month.month - 1);
    });
    root.addEventListener("focusout", event => {
        const next = event.relatedTarget as Element;
        if (monthEditorOpen() && insideMonthEditor(event.target as Element) && next && !insideMonthEditor(next) &&
            !toolbar.contains(next) && !next.closest(".b3-menu")) { closeMonthEditor(); }
    });
    root.addEventListener("pointerdown", event => {
        // 按钮完成点击后再转移焦点，避免失焦收起编辑区使鼠标落到另一行日期。
        if (hasMonthEditorFocus() && (event.target as Element).closest("button")) { event.preventDefault(); }
    });
    year.addEventListener("keydown", event => {
        if (event.key === "Enter" && !yearInput.isComposing() && !event.isComposing && event.keyCode !== 229) {
            event.preventDefault(); event.stopPropagation();
            closeMonthEditor("title");
        }
    });
    inputs.forEach(input => {
        if (timeInput) {
            input.addEventListener("paste", event => {
                if (!composing.size) {
                    pasteDateTime(event, options, input, setValue, input === timeInput && dateInput ? readDate() : undefined);
                }
            });
        }
        input.addEventListener("change", () => options.onChange?.("change"));
        input.addEventListener("compositionstart", () => { composing.add(input); notify(); });
        input.addEventListener("compositionend", () => { composing.delete(input); badInput = false; notify(true); render(); options.onChange?.("input"); });
        input.addEventListener("input", () => {
            if (composing.has(input)) { return; }
            badInput = false;
            const date = dateInput && parseDate(readDate());
            if (date) { focusDate = date; month = {...date, day: 1}; }
            render();
            notify(true);
            options.onChange?.("input");
        });
    });
    timeInput?.addEventListener("blur", () => {
        if (disposed || composing.has(timeInput)) { return; }
        commitTimeInput(timeInput);
        notify();
    });
    const shortcuts = doc.createElement("div");
    shortcuts.className = "date-picker__shortcuts";
    const today = makeButton(lang.calendarToday);
    today.classList.add("date-picker__today");
    today.disabled = !dateInput || candidate(localToday()) === undefined;
    today.addEventListener("click", () => selectDay(localToday()));
    const clear = makeButton(lang.clear);
    clear.disabled = !!options.required;
    clear.addEventListener("click", () => {
        if (composing.size || disposed || yearInput.isComposing()) { return; }
        badInput = false;
        setValue(""); render(); notify();
        clear.focus({preventScroll: true});
        options.onChange?.("clear");
        options.onSelect?.();
    });
    if (dateInput) { toolbar.append(monthHeading, previous, next, today); }
    shortcuts.append(clear);
    if (!options.hideFields) { root.append(fields); }
    if (dateInput) { root.append(toolbar, months, calendar); }
    if (!options.hideClear) { root.append(shortcuts); }
    root.append(error);
    host.append(root);
    render();
    notify();
    const focusTarget = () => calendar.querySelector<HTMLButtonElement>('button[tabindex="0"]') || inputs[0];
    return {
        element: root,
        clearButton: clear,
        draft: readValue,
        cancelMonthEdit,
        hasMonthEditorFocus,
        isComposing: () => composing.size > 0 || yearInput.isComposing(),
        validate,
        commit: (): string | undefined => {
            if (yearInput.isComposing()) { return; }
            if (!validate()) { notify(true); (Array.from(composing)[0] || inputs.find(input => !input.value) || inputs[0]).focus(); return; }
            if (timeInput) { commitTimeInput(timeInput); }
            return probe.value;
        },
        focusTarget,
        focus: () => focusTarget().focus({preventScroll: true}),
        destroy: () => { disposed = true; releaseSegments.forEach(release => release()); yearInput.destroy(); root.remove(); },
    };
};
