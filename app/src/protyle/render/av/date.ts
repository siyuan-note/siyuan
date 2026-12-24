import dayjs from "dayjs";
import {genCellValueByElement, updateCellsValue} from "./cell";
import {getFieldsByData} from "./view";
import {shouldSubmitDateEdit} from "./dateSubmit";
import {bindLunarDateEvent, getLunarDateHTML} from "./lunarDate";
import {bindInlineDatePicker, getInlineDateType, getInlineDateValue, setInlineDateValue, validateInlineDateInput} from "../../../datePicker/inline";
import {normalizeDateDraft} from "../../../datePicker/model";

export const getDateHTML = (cellElements: HTMLElement[], format?: TAVDateFormat) => {
    const cellValue = genCellValueByElement("date", cellElements[0]).date;
    if ((format ?? cellElements[0].dataset.dateFormat) === "lunar") {
        return getLunarDateHTML(cellValue);
    }
    const isNotTime = cellValue.isNotTime;
    let value = "";
    const currentDate = Date.now();
    if (cellValue.isNotEmpty) {
        value = dayjs(cellValue.content).format(isNotTime ? "YYYY-MM-DD" : "YYYY-MM-DD HH:mm");
        const year = value.split("-")[0];
        if (year.length !== 4) {
            value = new Array(4 - year.length).fill(0).join("") + value;
        }
    } else {
        value = dayjs(currentDate).format(isNotTime ? "YYYY-MM-DD" : "YYYY-MM-DD HH:mm");
    }
    let value2 = "";
    const hasEndValue = cellValue.isNotEmpty2 && !!cellValue.content2;
    if (hasEndValue) {
        value2 = dayjs(cellValue.content2).format(isNotTime ? "YYYY-MM-DD" : "YYYY-MM-DD HH:mm");
        const year = value2.split("-")[0];
        if (year.length !== 4) {
            value2 = new Array(4 - year.length).fill(0).join("") + value2;
        }
    } else if (cellValue.hasEndDate) {
        value2 = value;
    }
    const originalEnd = hasEndValue ? cellValue.content2 : cellValue.hasEndDate && cellValue.isNotEmpty ? cellValue.content : "";
    const endWithTime = hasEndValue ? dayjs(cellValue.content2).format("YYYY-MM-DD HH:mm") :
        cellValue.hasEndDate ? dayjs(cellValue.content || currentDate).format("YYYY-MM-DD HH:mm") : "";
    return `<div class="b3-menu__items">
<div>
    <label class="b3-menu__item">
        <span class="fn__flex-center">${window.siyuan.languages.endDate}</span>
        <span class="fn__space fn__flex-1"></span>
        <input data-date-end type="checkbox" class="b3-switch b3-switch--menu"${cellValue.hasEndDate ? " checked" : ""}>
    </label>
    <label class="b3-menu__item">
        <span class="fn__flex-center">${window.siyuan.languages.includeTime}</span>
        <span class="fn__space fn__flex-1"></span>
        <input data-date-include-time type="checkbox" class="b3-switch b3-switch--menu"${isNotTime ? "" : " checked"}>
    </label>
    <button class="b3-menu__separator"></button>
    <label class="date-picker__endpoint"><span class="ft__smaller">${window.siyuan.languages.startDate}</span>
    <input data-date-endpoint type="${isNotTime ? "date" : "datetime-local"}" max="${isNotTime ? "9999-12-31" : "9999-12-31 23:59"}" value="${value}" data-original-timestamp="${cellValue.isNotEmpty ? cellValue.content : ""}" data-value="${dayjs(cellValue.content || currentDate).format("YYYY-MM-DD HH:mm")}" class="b3-text-field"></label>
    <label class="date-picker__endpoint${cellValue.hasEndDate ? "" : " fn__none"}"><span class="ft__smaller">${window.siyuan.languages.endDate}</span>
    <input data-date-endpoint type="${isNotTime ? "date" : "datetime-local"}" max="${isNotTime ? "9999-12-31" : "9999-12-31 23:59"}" value="${value2}" data-original-timestamp="${originalEnd}" data-value="${endWithTime}" class="b3-text-field${cellValue.hasEndDate ? "" : " fn__none"}"></label>
    <div data-date-inline></div>
    <div class="date-picker__actions">
        <button type="button" class="b3-button b3-button--cancel b3-button--wrap" data-type="clearDate">
            <svg><use xlink:href="#iconTrashcan"></use></svg>${window.siyuan.languages.clear}
        </button>
        <button type="button" class="b3-button b3-button--text b3-button--wrap" data-date-confirm>${window.siyuan.languages.confirm}</button>
    </div>
</div>
</div>`;
};

export const bindDateEvent = (options: {
    protyle: IProtyle,
    data: IAV,
    menuElement: HTMLElement,
    blockElement: Element,
    cellElements: HTMLElement[],
    requireExplicitChange?: boolean,
    format?: TAVDateFormat,
}) => {
    const format = options.format ?? options.cellElements?.[0]?.dataset.dateFormat;
    if (format === "lunar") {
        return bindLunarDateEvent(options);
    }
    const endpoints = Array.from(options.menuElement.querySelectorAll<HTMLInputElement>("[data-date-endpoint]"));
    const [start, end] = endpoints;
    const hasEnd = options.menuElement.querySelector<HTMLInputElement>("[data-date-end]");
    const includeTime = options.menuElement.querySelector<HTMLInputElement>("[data-date-include-time]");
    let dirty = false;
    let submitted = false;
    const timeEdited = [false, false];

    endpoints.forEach(input => input.addEventListener("input", () => { dirty = true; }));
    const picker = bindInlineDatePicker(options.menuElement.querySelector("[data-date-inline]"), endpoints, {
        dateFormat: format === "day-month-year" || format === "month-day-year" || format === "year-month-day" ? format : undefined,
        normalizeDateDraft,
        onConfirmDay: () => confirmDate(),
        onChange: (input, state) => {
            if (state.part === "time") { timeEdited[input === start ? 0 : 1] = true; }
            if (!state.valid || state.kind === "input") { return; }
            dirty = true;
        },
    });
    picker.activate(start);
    const buildDateStr = (index: number): string => {
        const inputVal = getInlineDateValue(endpoints[index]);
        if (inputVal) {
            return inputVal.length > 10 ? inputVal : inputVal + " 00:00";
        }
        return "";
    };

    const timestamp = (index: number) => {
        const value = getInlineDateValue(endpoints[index]);
        if (!value) { return 0; }
        const parsed = getFullYearTime(value);
        const original = Number(endpoints[index].dataset.originalTimestamp);
        if (!original || timeEdited[index] || !includeTime.checked ||
            value.substring(11) !== dayjs(original).format("HH:mm")) { return parsed; }
        // 分钟界面未编辑时间时，保留存量值中不可见的秒和毫秒。
        if (value.substring(0, 10) === dayjs(original).format("YYYY-MM-DD")) { return original; }
        return parsed + ((original % 60000) + 60000) % 60000;
    };
    const validateEndpoint = (input: HTMLInputElement, index: number) => {
        if (!validateInlineDateInput(input)) { return false; }
        // 数据库以时间戳 0 表示空值，不允许将输入的日期静默清空。
        if (getInlineDateValue(input) && !timestamp(index)) {
            input.setCustomValidity(window.siyuan.languages.invalid);
            input.setAttribute("aria-invalid", "true");
            return false;
        }
        return true;
    };
    const validate = () => picker.validate() && endpoints.every(validateEndpoint);
    const submit = () => {
        if (submitted || !validate() || !shouldSubmitDateEdit(dirty, options.requireExplicitChange === true)) {
            return;
        }
        const content1 = timestamp(0);
        const content2 = timestamp(1);
        submitted = true;
        updateCellsValue(options.protyle, options.blockElement as HTMLElement, {
            content: content1,
            isNotEmpty: content1 !== 0,
            content2: content2,
            isNotEmpty2: content2 !== 0,
            hasEndDate: hasEnd.checked,
            isNotTime: !includeTime.checked,
        }, options.cellElements, getFieldsByData(options.data));
    };

    const confirmDate = () => {
        if (submitted) { return; }
        dirty = true;
        submit();
        if (submitted) {
            options.menuElement.closest(".av__panel")?.dispatchEvent(new CustomEvent("click", {detail: "close"}));
        } else {
            endpoints.find(input => !input.validity.valid)?.reportValidity();
        }
    };

    options.menuElement.querySelector("[data-date-confirm]").addEventListener("click", event => {
        event.stopPropagation();
        confirmDate();
    });
    [start, end, hasEnd, includeTime].forEach(item => {
        item.addEventListener("keydown", (event) => {
            if (event.key !== "Escape") {
                event.stopPropagation();
            }
            if (event.defaultPrevented || event.isComposing || event.keyCode === 229) {
                return;
            }
            if (event.key === "Enter") {
                event.preventDefault();
                confirmDate();
            }
        });
    });
    start.addEventListener("change", () => {
        dirty = true;
        start.dataset.value = buildDateStr(0);
    });
    end.addEventListener("change", () => {
        dirty = true;
        end.dataset.value = buildDateStr(1);
    });
    hasEnd.addEventListener("change", () => {
        if (!hasEnd.checked && !validateEndpoint(end, 1)) {
            hasEnd.checked = true;
            end.reportValidity();
            return;
        }
        dirty = true;
        if (hasEnd.checked) {
            if (!getInlineDateValue(end) && validateInlineDateInput(start)) {
                const startValue = getInlineDateValue(start);
                setInlineDateValue(end, startValue);
                const useCachedTime = !includeTime.checked && startValue && start.dataset.value.slice(0, 10) === startValue;
                end.dataset.value = useCachedTime ? start.dataset.value : buildDateStr(1);
                end.dataset.originalTimestamp = useCachedTime ? start.dataset.originalTimestamp : String(timestamp(0));
                timeEdited[1] = !!useCachedTime && timeEdited[0];
            }
            end.classList.remove("fn__none");
        } else {
            end.classList.add("fn__none");
        }
        end.closest(".date-picker__endpoint")?.classList.toggle("fn__none", !hasEnd.checked);
        picker.update();
    });
    includeTime.addEventListener("change", () => {
        if (!validate()) {
            includeTime.checked = !includeTime.checked;
            return;
        }
        dirty = true;
        endpoints.forEach(input => {
            const value = getInlineDateValue(input);
            if (getInlineDateType(input) === "datetime-local" || value !== input.dataset.value.substring(0, 10)) {
                input.dataset.value = value ? value.length > 10 ? value : value + " 00:00" : "";
            }
        });
        endpoints.forEach(input => {
            input.dataset.datePickerType = includeTime.checked ? "datetime-local" : "date";
            input.setAttribute("max", includeTime.checked ? "9999-12-31 23:59" : "9999-12-31");
            if (includeTime.checked) {
                setInlineDateValue(input, input.dataset.value);
            } else {
                input.value = input.dataset.value.substring(0, 10);
            }
        });
        picker.update();
    });
    return () => {
        submit();
        picker.destroy();
    };
};

const getFullYearTime = (dateStr: string) => {
    // ISO 本地时间保留 0001 至 0099 年，避免浏览器将年份当作月份或转换为两位年份。
    const date = new Date(dateStr.length === 10 ? dateStr + "T00:00" : dateStr.replace(" ", "T"));
    // 夏令时跳过的时刻不能自动进位。全天日期只校验日期，兼容当地午夜跳时。
    if (date.getDate() !== Number(dateStr.slice(8, 10)) || dateStr.length > 10 &&
        (date.getHours() !== Number(dateStr.slice(11, 13)) || date.getMinutes() !== Number(dateStr.slice(14, 16)))) {
        return NaN;
    }
    return date.getTime();
};
