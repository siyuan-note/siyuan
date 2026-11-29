import dayjs from "dayjs";
import {genCellValueByElement, updateCellsValue} from "./cell";
import {getFieldsByData} from "./view";
import {shouldSubmitDateEdit} from "./dateSubmit";
import {bindLunarDateEvent, getLunarDateHTML} from "./lunarDate";
import {bindInlineDatePicker, validateInlineDateInput} from "../../../datePicker/inline";
import {getDateInputType, getDateInputValue, setDateInputValue} from "../../../datePicker/field";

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
    <label class="date-picker__endpoint"><span class="ft__smaller">${window.siyuan.languages.startDate}</span>
    <input type="${isNotTime ? "date" : "datetime-local"}" max="${isNotTime ? "9999-12-31" : "9999-12-31 23:59"}" value="${value}" data-original-timestamp="${cellValue.isNotEmpty ? cellValue.content : ""}" data-value="${dayjs(cellValue.content || currentDate).format("YYYY-MM-DD HH:mm")}" class="b3-text-field"></label>
    <label class="date-picker__endpoint${cellValue.hasEndDate ? "" : " fn__none"}"><span class="ft__smaller">${window.siyuan.languages.endDate}</span>
    <input type="${isNotTime ? "date" : "datetime-local"}" max="${isNotTime ? "9999-12-31" : "9999-12-31 23:59"}" value="${value2}" data-original-timestamp="${originalEnd}" data-value="${endWithTime}" class="b3-text-field${cellValue.hasEndDate ? "" : " fn__none"}"></label>
    <button class="b3-menu__separator"></button>
    <label class="b3-menu__item">
        <span class="fn__flex-center">${window.siyuan.languages.endDate}</span>
        <span class="fn__space fn__flex-1"></span>
        <input type="checkbox" class="b3-switch b3-switch--menu"${cellValue.hasEndDate ? " checked" : ""}>
    </label>
    <label class="b3-menu__item">
        <span class="fn__flex-center">${window.siyuan.languages.includeTime}</span>
        <span class="fn__space fn__flex-1"></span>
        <input type="checkbox" class="b3-switch b3-switch--menu"${isNotTime ? "" : " checked"}>
    </label>
    <button class="b3-menu__separator"></button>
    <div data-date-inline></div>
    <button class="b3-menu__item" data-type="clearDate">
        <svg class="b3-menu__icon"><use xlink:href="#iconTrashcan"></use></svg>
        <span class="b3-menu__label">${window.siyuan.languages.clear}</span>
    </button>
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
    if ((options.format ?? options.cellElements?.[0]?.dataset.dateFormat) === "lunar") {
        return bindLunarDateEvent(options);
    }
    const inputElements: NodeListOf<HTMLInputElement> = options.menuElement.querySelectorAll("input");
    const dateInputs = [inputElements[0], inputElements[1]];
    let dirty = false;
    let submitted = false;
    const timeEdited = [false, false];
    const lastTimes = dateInputs.map(input => getDateInputValue(input).split("T")[1]);

    dateInputs.forEach((input, index) => input.addEventListener("input", (event: InputEvent) => {
        dirty = true;
        if (input.validity.badInput || input.type === "text" && !input.validity.valid) { return; }
        const time = getDateInputValue(input).split("T")[1];
        if (time && (time !== lastTimes[index] || event.inputType === "insertFromPaste" && /[T \t]\d{1,2}:/.test(event.data))) {
            timeEdited[index] = true;
        }
        lastTimes[index] = time;
    }));
    const picker = bindInlineDatePicker(options.menuElement.querySelector("[data-date-inline]"), dateInputs);
    picker.activate(inputElements[0]);
    const validate = () => picker.validate() && dateInputs.every(input => validateInlineDateInput(input));

    const buildDateStr = (index: number): string => {
        const input = inputElements[index];
        const value = getDateInputValue(input);
        return value && (getDateInputType(input) === "date" ? value + "T00:00" : value);
    };

    const timestamp = (index: number) => {
        const value = buildDateStr(index);
        const parsed = new Date(value).getTime() || 0;
        const original = Number(inputElements[index].dataset.originalTimestamp);
        if (!parsed || !original || timeEdited[index] || !inputElements[3].checked ||
            value.substring(11) !== dayjs(original).format("HH:mm")) { return parsed; }
        // 分钟界面未编辑时间时，保留存量值中不可见的秒和毫秒。
        if (value.substring(0, 10) === dayjs(original).format("YYYY-MM-DD")) { return original; }
        return parsed + ((original % 60000) + 60000) % 60000;
    };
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
            hasEndDate: inputElements[2].checked,
            isNotTime: !inputElements[3].checked,
        }, options.cellElements, getFieldsByData(options.data));
    };

    inputElements.forEach(item => {
        item.addEventListener("keydown", (event) => {
            if (event.key !== "Escape") {
                event.stopPropagation();
            }
            if (event.defaultPrevented || event.isComposing || event.keyCode === 229) {
                return;
            }
            if (event.key === "Enter") {
                dirty = true;
                if (!validate()) {
                    dateInputs.find(input => input.willValidate && !input.validity.valid &&
                        !input.classList.contains("fn__none"))?.reportValidity();
                    return;
                }
                submit();
                document.querySelector(".av__panel")?.dispatchEvent(new CustomEvent("click", {detail: "close"}));
            }
        });
    });
    dateInputs.forEach((input, index) => input.addEventListener("change", () => {
        dirty = true;
        if (!input.validity.badInput && (input.type !== "text" || input.validity.valid)) { input.dataset.value = buildDateStr(index); }
    }));
    inputElements[2].addEventListener("change", () => {
        dirty = true;
        if (inputElements[2].checked) {
            const start = inputElements[0];
            const end = inputElements[1];
            if (!getDateInputValue(end) && !end.validity.badInput && validateInlineDateInput(start)) {
                const startValue = getDateInputValue(start);
                setDateInputValue(end, startValue);
                lastTimes[1] = lastTimes[0];
                const useCachedTime = !inputElements[3].checked && startValue && start.dataset.value.slice(0, 10) === startValue;
                end.dataset.value = useCachedTime ? start.dataset.value : buildDateStr(1);
                end.dataset.originalTimestamp = useCachedTime ? start.dataset.originalTimestamp : String(timestamp(0));
                timeEdited[1] = !!useCachedTime && timeEdited[0];
            }
            inputElements[1].classList.remove("fn__none");
        } else {
            inputElements[1].classList.add("fn__none");
        }
        inputElements[1].closest(".date-picker__endpoint")?.classList.toggle("fn__none", !inputElements[2].checked);
        picker.update();
    });
    inputElements[3].addEventListener("change", () => {
        if (!validate()) {
            inputElements[3].checked = !inputElements[3].checked;
            return;
        }
        dirty = true;
        dateInputs.forEach((input, index) => {
            const value = getDateInputValue(input);
            if (getDateInputType(input) === "datetime-local" || value !== input.dataset.value.substring(0, 10)) {
                input.dataset.value = buildDateStr(index);
            }
            const withTime = inputElements[3].checked;
            input.max = withTime ? "9999-12-31T23:59" : "9999-12-31";
            setDateInputValue(input, withTime ? input.dataset.value : input.dataset.value.substring(0, 10), withTime ? "datetime-local" : "date");
            lastTimes[index] = getDateInputValue(input).split("T")[1];
        });
        picker.update();
    });
    return () => {
        submit();
        picker.destroy();
    };
};
