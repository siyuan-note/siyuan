export type TDateInputFormat = "day-month-year" | "month-day-year" | "year-month-day";

// 格式只决定输入框的显示和分段顺序，日历、校验和宿主仍使用标准日期。
export const getDateInputLayout = (format?: TDateInputFormat) => {
    const pattern = format === "day-month-year" ? "DD/MM/YYYY" : format === "month-day-year" ? "MM/DD/YYYY" :
        format === "year-month-day" ? "YYYY/MM/DD" : "YYYY-MM-DD";
    const separator = pattern.includes("/") ? "/" : "-";
    const labels = pattern.split(separator);
    const year = labels.indexOf("YYYY");
    const month = labels.indexOf("MM");
    const day = labels.indexOf("DD");
    const display = (value: string) => {
        if (!format || !/^\d{4,}-\d{2}-\d{2}$/.test(value)) { return value; }
        const parts = value.split("-");
        return labels.map(label => parts[label === "YYYY" ? 0 : label === "MM" ? 1 : 2]).join(separator);
    };
    const toISO = (value: string) => {
        if (!format) { return value; }
        const parts = value.split(separator);
        if (parts.length !== 3 || !/^\d{4,}$/.test(parts[year]) ||
            !/^\d{1,2}$/.test(parts[month]) || !/^\d{1,2}$/.test(parts[day])) { return value; }
        return `${parts[year]}-${parts[month].padStart(2, "0")}-${parts[day].padStart(2, "0")}`;
    };
    return {pattern, labels, separator, year, month, day, display, toISO};
};

export type TDatePickerType = "date" | "datetime-local" | "time";
export interface ICivilDate {year: number; month: number; day: number}
export interface IDateConstraints {
    type: TDatePickerType;
    min?: string;
    max?: string;
    step?: string;
    required?: boolean;
    stepBase?: string;
}
export type TDateValidity = "valid" | "required" | "format" | "min" | "max" | "step";
const DAY = 86400000;
const pad = (value: number | string, length = 2) => String(value).padStart(length, "0");
export const isDatePickerType = (type: string): type is TDatePickerType =>
    type === "date" || type === "datetime-local" || type === "time";
export const daysInMonth = (year: number, month: number) =>
    month === 2 ? (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28) :
        [4, 6, 9, 11].includes(month) ? 30 : 31;
export const formatDate = (date: ICivilDate) => `${pad(date.year, 4)}-${pad(date.month)}-${pad(date.day)}`;
export const parseDate = (value: string): ICivilDate | undefined => {
    const match = /^(\d{4,})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) { return; }
    const [year, month, day] = match.slice(1).map(Number);
    if (year < 1 || year > 275760 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) { return; }
    if (year === 275760 && (month > 9 || (month === 9 && day > 13))) { return; }
    return {year, month, day};
};
export const dateToDays = ({year, month, day}: ICivilDate) => {
    const previous = year - 1;
    let days = previous * 365 + Math.floor(previous / 4) - Math.floor(previous / 100) + Math.floor(previous / 400);
    for (let i = 1; i < month; i++) { days += daysInMonth(year, i); }
    return days + day - 719163;
};
export const daysToDate = (days: number): ICivilDate => {
    let year = Math.max(1, Math.min(275760, Math.floor((days + 719162) / 365.2425) + 1));
    while (year > 1 && dateToDays({year, month: 1, day: 1}) > days) { year--; }
    while (year < 275760 && dateToDays({year: year + 1, month: 1, day: 1}) <= days) { year++; }
    let remaining = days - dateToDays({year, month: 1, day: 1});
    let month = 1;
    while (month < 12 && remaining >= daysInMonth(year, month)) { remaining -= daysInMonth(year, month++); }
    return {year, month, day: remaining + 1};
};
export const addDays = (date: ICivilDate, amount: number) => daysToDate(Math.max(dateToDays({year: 1, month: 1, day: 1}),
    Math.min(dateToDays({year: 275760, month: 9, day: 13}), dateToDays(date) + amount)));
export const addMonths = (date: ICivilDate, amount: number): ICivilDate => {
    const serial = Math.max(12, Math.min(275760 * 12 + 8, date.year * 12 + date.month - 1 + amount));
    const year = Math.floor(serial / 12);
    const month = serial % 12 + 1;
    return {year, month, day: Math.min(date.day, daysInMonth(year, month), year === 275760 && month === 9 ? 13 : 31)};
};
export const normalizeDateDraft = (value: string) => {
    const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value) ||
        /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(value) ||
        /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/.exec(value) ||
        /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(value) ||
        /^(\d{4})(\d{2})(\d{2})$/.exec(value);
    if (!match) { return value; }
    const [, year, month, day] = match;
    return `${year}-${pad(month)}-${pad(day)}`;
};
export const normalizeTimeDraft = (value: string) => {
    if (!/^\d{3,4}$/.test(value)) { return value; }
    const hours = value.slice(0, -2).padStart(2, "0");
    const minutes = value.slice(-2);
    return Number(hours) < 24 && Number(minutes) < 60 ? `${hours}:${minutes}` : value;
};
export const parseTime = (value: string): number | undefined => {
    const match = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
    if (!match) { return; }
    const [hour, minute, second] = [Number(match[1]), Number(match[2]), Number(match[3] || 0)];
    if (hour > 23 || minute > 59 || second > 59) { return; }
    return ((hour * 60 + minute) * 60 + second) * 1000 + Number((match[4] || "").padEnd(3, "0"));
};
const pastedDate = (value: string, format?: TDateInputFormat) => {
    const match = /^(\d{1,2})([-./])(\d{1,2})\2(\d{4})$/.exec(value);
    if (!match) { return normalizeDateDraft(value); }
    const [, first, , second, year] = match;
    // 年份在末尾时以列设置为准。没有月日顺序时，只接受能唯一确定月份的日期。
    let dayFirst = format === "day-month-year";
    if (!dayFirst && format !== "month-day-year") {
        if (Number(first) <= 12 && Number(second) <= 12 && Number(first) !== Number(second)) { return; }
        dayFirst = Number(first) > 12;
    }
    return `${year}-${pad(dayFirst ? second : first)}-${pad(dayFirst ? first : second)}`;
};

const normalizePastedText = (text: string) => text.trim()
    .replace(/[０-９：／．－]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[^\S\r\n]+/g, " ");

export const parsePastedTime = (text: string) => {
    const value = normalizePastedText(text);
    const time = value.replace(/^(\d{2})(\d{2})(\d{2})$/, "$1:$2:$3")
        .replace(/[时時点點](\d{1,2})分(?:(\d{1,2})秒)?$/, (_, minute, second) => ":" + minute + (second ? ":" + second : ""));
    const match = /^(?:(上午|下午) *)?(\d{1,2}):(\d{1,2})(?::(\d{1,2})(\.\d{1,3})?)?(?: *(am|pm))?$/i.exec(normalizeTimeDraft(time));
    if (!match) { return; }
    const [, prefix, hours, minutes, seconds, fraction, suffix] = match;
    if (prefix && suffix) { return; }
    let hour = Number(hours);
    if (prefix || suffix) {
        if (hour < 1 || hour > 12) { return; }
        hour = hour % 12 + (prefix === "下午" || suffix?.toLowerCase() === "pm" ? 12 : 0);
    }
    const result = `${pad(hour)}:${pad(minutes)}` + (seconds ? ":" + pad(seconds) + (fraction || "") : "");
    return parseTime(result) === undefined ? undefined : result;
};

// undefined 交给原有单字段粘贴逻辑，null 拦截非法或有歧义的完整日期时间。
export const parsePastedDateTime = (text: string, format?: TDateInputFormat): string | null | undefined => {
    const value = normalizePastedText(text)
        .replace(/^(\d{8})(\d{4}|\d{6})$/, "$1 $2").replace(/日(?=上午|下午|\d)/, "日 ");
    const parts = /^(\d[\d年月日./-]+)(?:,? |[Tt])(.+)$/.exec(value);
    if (!parts) { return; }
    const date = pastedDate(parts[1], format);
    const time = parsePastedTime(parts[2]);
    if (!date || !parseDate(date) || !time) { return null; }
    return `${date}T${time}`;
};

export const formatTime = (value: number) => {
    const hour = Math.floor(value / 3600000);
    const minute = Math.floor(value / 60000) % 60;
    const second = Math.floor(value / 1000) % 60;
    const fraction = value % 1000;
    return `${pad(hour)}:${pad(minute)}` + (second || fraction ? `:${pad(second)}` : "") +
        (fraction ? "." + pad(fraction, 3).replace(/0+$/, "") : "");
};
export const valueToNumber = (value: string, type: TDatePickerType): number | undefined => {
    if (type === "time") { return parseTime(value); }
    const parts = value.split("T");
    if (parts.length !== (type === "date" ? 1 : 2)) { return; }
    const date = parseDate(parts[0]);
    const time = type === "date" ? 0 : parseTime(parts[1]);
    if (!date || time === undefined) { return; }
    const number = dateToDays(date) * DAY + time;
    if (number > 8640000000000000) { return; }
    return number;
};
const stepSize = (options: IDateConstraints) => {
    if (options.step?.toLowerCase() === "any") { return 0; }
    const valid = /^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(options.step || "") &&
        Number.isFinite(Number(options.step)) && /[1-9]/.test(options.step.split(/[eE]/)[0]);
    const raw = valid ? options.step : options.type === "date" ? "1" : "60";
    const [mantissa, exponent = "0"] = raw.split(/[eE]/);
    const [integer, fraction = ""] = mantissa.split(".");
    const digits = (integer + fraction).replace(/^0+/, "");
    const point = digits.length + Number(exponent) + (options.type === "date" ? 0 : 3) - fraction.length;
    // 直接按十进制数位取整，避免 0.5005 * 1000 的二进制误差把 501 毫秒变成 500 毫秒。
    const units = point <= 0 ? 1 : point >= digits.length ? Number(`${digits}e${point - digits.length}`) :
        Number(digits.substring(0, point)) + (digits[point] >= "5" ? 1 : 0);
    return Math.min(Number.MAX_VALUE, Math.max(1, units) * (options.type === "date" ? DAY : 1));
};
const constraintNumber = (value: string, type: TDatePickerType) =>
    valueToNumber(type === "datetime-local" ? (value || "").replace(" ", "T") : value || "", type);
const stepBase = (options: IDateConstraints) => constraintNumber(options.min, options.type) ??
    constraintNumber(options.stepBase, options.type) ?? 0;
export const validateDateValue = (value: string, options: IDateConstraints): TDateValidity => {
    if (value === "") { return options.required ? "required" : "valid"; }
    const number = valueToNumber(value, options.type);
    if (number === undefined) { return "format"; }
    const min = constraintNumber(options.min, options.type);
    const max = constraintNumber(options.max, options.type);
    if (options.type === "time" && min !== undefined && max !== undefined && min > max) {
        if (number < min && number > max) { return "min"; }
    } else {
        if (min !== undefined && number < min) { return "min"; }
        if (max !== undefined && number > max) { return "max"; }
    }
    const step = stepSize(options);
    if (step && (number - stepBase(options)) % step !== 0) { return "step"; }
    return "valid";
};
export const candidateForDay = (date: ICivilDate, options: IDateConstraints, time = "00:00"): string | undefined => {
    const day = formatDate(date);
    if (options.type === "date") { return validateDateValue(day, options) === "valid" ? day : undefined; }
    const preferred = `${day}T${time}`;
    if (validateDateValue(preferred, options) === "valid") { return preferred; }
    const start = dateToDays(date) * DAY;
    const min = Math.max(start, constraintNumber(options.min, options.type) ?? start);
    const max = Math.min(start + DAY - 1, constraintNumber(options.max, options.type) ?? start + DAY - 1);
    const step = stepSize(options);
    const base = stepBase(options);
    const number = step ? base + Math.ceil((min - base) / step) * step : min;
    if (number > max || number < start) { return; }
    const value = `${day}T${formatTime(Math.round(number - start))}`;
    return validateDateValue(value, options) === "valid" ? value : undefined;
};
export const weekday = (date: ICivilDate) => ((dateToDays(date) + 4) % 7 + 7) % 7;
export const localToday = (now = new Date()): ICivilDate => ({year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate()});
