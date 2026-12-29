import {Constants} from "../../../constants";
import {isMobile} from "../../../util/functions";
import {Menu} from "../../../plugin/Menu";
import {toggleMenu} from "../../../menus/menuToggle";
import {parseCanvasColor} from "../../../util/color";
import {escapeHtml, escapeHtmlTextAndAttr} from "../../../util/escape";
import {loadECharts} from "../../util/echarts";
import {transaction} from "../../wysiwyg/transaction";
import {isAVDateType, isAVSelectType} from "./capabilities";
import {replaceAVContainer} from "./container";
import {finishAVLocate} from "./locate";
import {avRender, genTabHeaderHTML, updateSearch} from "./render";
import {bindAvSearch, captureAvSearchSelection, deferAvSearchRender} from "./search";
import {getAVData, setAVData} from "./virtualScroll";

type ChartChoice = {value: string; label: string};
type ChartControl = {key: keyof IAVChartSettings; label: string; choices: ChartChoice[]};

const isGroupField = (field: IAVColumn) => isAVDateType(field.type) || isAVSelectType(field.type) || field.type === "text";

const getChartControls = (view: IAVTable): ChartControl[] => {
    const lang = window.siyuan.languages;
    const fields = (columns: IAVColumn[]): ChartChoice[] => columns.map(column => ({value: column.id, label: column.name}));
    const controls: ChartControl[] = [{
        key: "type", label: lang.type, choices: [
            {value: "bar", label: lang.avChartBar}, {value: "line", label: lang.avChartLine}, {value: "pie", label: lang.avChartPie},
        ],
    }, {key: "groupKeyID", label: lang.group, choices: fields(view.columns.filter(isGroupField))}];
    if (isAVDateType(view.columns.find(column => column.id === view.chart.groupKeyID)?.type)) {
        controls.push({key: "dateUnit", label: lang.date, choices: [
            {value: "day", label: lang.day}, {value: "month", label: lang.month}, {value: "year", label: lang.year},
        ]});
    }
    controls.push({key: "aggregate", label: lang.calc, choices: [
        {value: "count", label: lang.calcOperatorCountAll}, {value: "sum", label: lang.calcOperatorSum},
        {value: "average", label: lang.calcOperatorAverage},
    ]});
    if (view.chart.aggregate !== "count") {
        controls.push({key: "numberKeyID", label: lang.number, choices: fields(view.columns.filter(column => column.type === "number"))});
    }
    return controls;
};

const chartColors = (element: Element, group?: IAVColumn) => {
    const style = getComputedStyle(element);
    const token = (name: string) => style.getPropertyValue(name).trim();
    const palette = token("--b3-av-chart-colors").split(/\s+/).filter(Boolean);
    const options = new Map(group?.options?.map(option => [option.name, option]));
    const mode = window.siyuan.config.appearance.mode === 1 ? "dark" : "light";
    const channels = new Map<string, ReturnType<typeof parseCanvasColor>>();
    const rgb = (color: string) => {
        if (!channels.has(color)) {
            channels.set(color, parseCanvasColor(color));
        }
        return channels.get(color);
    };
    const category = (name: string) => {
        const option = options.get(name);
        if (!option) {
            return;
        }
        const custom = option.resolvedColor?.[mode];
        const text = custom?.color || token("--b3-font-color" + option.color);
        const background = custom?.backgroundColor || token("--b3-font-background" + option.color);
        // 标签的前景色和底色分别用于文字和小面积衬底，图表取两者之间的色调。
        const fg = rgb(text);
        const bg = rgb(background);
        if (!fg || !bg) {
            return text || background || undefined;
        }
        const mixed = [0, 1, 2].map(i => Math.round(fg[i] * .6 + bg[i] * .4));
        return `rgb(${mixed.join(",")})`;
    };
    return {category, palette, ink: token("--b3-theme-on-surface"), line: token("--b3-border-color"),
        background: token("--b3-theme-background")};
};

export const databaseChartOption = (type: IAVChartSettings["type"], points: IAVTable["chartPoints"],
                                    aggregate: IAVChartSettings["aggregate"] = "count", group?: IAVColumn,
                                    element: Element = document.documentElement) => {
    const lang = window.siyuan.languages;
    const colors = chartColors(element, group);
    const base = {backgroundColor: "transparent", animation: false,
        ...(colors.palette.length ? {color: colors.palette} : {}),
        tooltip: {renderMode: "richText", confine: true, borderWidth: 0, borderRadius: 6, padding: [7, 10]}};
    if (type === "pie") {
        const fold = points.length > 24 && (aggregate !== "average" || points.every(point => point.samples > 0));
        const data = fold ? [...points].sort((a, b) => b.value - a.value) : points;
        // 饼图只需各组的相对大小，先缩放可避免多个有限数值相加后溢出。
        const scale = data.reduce((max, point) => Math.max(max, point.value), 0) || 1;
        const slices = (fold ? data.slice(0, 23) : data).map(point => ({
            name: point.name || lang.empty, value: point.value / scale, original: point.value,
            itemStyle: {color: colors.category(point.name)},
        }));
        if (fold) {
            let total = 0;
            let samples = 0;
            for (let i = 23; i < data.length; i++) {
                const count = aggregate === "average" ? data[i].samples : 1;
                total += data[i].value / scale * count;
                samples += count;
            }
            const value = aggregate === "average" ? total / samples : total;
            slices.push({name: lang.configGroupOthers, value, original: value * scale, itemStyle: {color: colors.ink}});
        }
        const compact = slices.length > 12;
        const wrapLegend = slices.length <= 8 && slices.every(slice => slice.name.length <= 6);
        const legend = {show: true, type: wrapLegend ? "plain" : "scroll", bottom: 4, left: "center", width: "96%",
            itemWidth: 12, itemHeight: 10, itemGap: 8, pageIconSize: 12, textStyle: {color: colors.ink}};
        const compactSeries = {center: ["50%", "45%"], radius: "66%", percentPrecision: 1, minShowLabelAngle: 20,
            label: {position: "inside", formatter: "{d}%"}, labelLine: {show: false}};
        const series = {type, labelLayout: {hideOverlap: true}, data: slices,
            itemStyle: {borderColor: colors.background, borderWidth: 1}};
        const format = new Intl.NumberFormat(window.siyuan.config.lang, {maximumSignificantDigits: 15});
        const formatter = ({dataIndex, percent}: {dataIndex: number, percent: number}) => {
            const slice = slices[dataIndex];
            const value = Number.isFinite(slice.original) ? format.format(slice.original) + "  " : "";
            return `${slice.name}  ${value}${percent}%`;
        };
        return {...base, tooltip: {...base.tooltip, formatter},
            legend: compact ? legend : {show: false},
            series: [compact ? {...series, ...compactSeries} : {...series, radius: "65%", label: {formatter: "{b}: {d}%"}}],
            media: compact ? [] : [{query: {maxWidth: 480}, option: {legend, series: [compactSeries]}}]};
    }
    const zoom = points.length > 40;
    const sameYear = isAVDateType(group?.type) && points.every(point =>
        /^\d{4}-\d{2}-\d{2}$/.test(point.name) && point.name.slice(0, 4) === points[0].name.slice(0, 4));
    const series = type === "bar" ? {type, barMaxWidth: 56, barWidth: "58%", itemStyle: {borderRadius: [3, 3, 0, 0]},
        data: points.map(point => {
            const color = colors.category(point.name);
            return color ? {value: point.value, itemStyle: {color}} : point.value;
        })} : {type, symbol: "circle", symbolSize: 6, lineStyle: {width: 2}, data: points.map(point => point.value)};
    const edge = sameYear ? 18 : 40;
    return {...base, grid: {left: Math.max(8, edge - 20), right: edge, top: 20, bottom: zoom ? 50 : 16, containLabel: true},
        dataZoom: zoom ? [{type: "slider", startValue: 0, endValue: 39, bottom: 8, height: 24, showDataShadow: false}] : [],
        xAxis: {type: "category", data: points.map(point => point.name || lang.empty),
            axisLine: {lineStyle: {color: colors.line}}, axisTick: {show: false},
            axisLabel: {hideOverlap: true, color: colors.ink, margin: 10, width: 80, overflow: "truncate",
                showMinLabel: true, showMaxLabel: true,
                formatter: (name: string) => sameYear ? name.slice(5) : name}},
        yAxis: {type: "value", axisLabel: {color: colors.ink}, splitLine: {lineStyle: {color: colors.line, opacity: .65}}},
        series: [series]};
};

type Plot = HTMLElement & {option: (element: Element) => ReturnType<typeof databaseChartOption>};

const createPlot = (option: Plot["option"]) => {
    const tag = "siyuan-av-chart";
    if (!customElements.get(tag)) {
        customElements.define(tag, class extends HTMLElement {
            option: Plot["option"];
            private observer: ResizeObserver;
            private chart: ReturnType<typeof window.echarts.init>;

            async connectedCallback() {
                try {
                    await loadECharts();
                    if (!this.isConnected || !this.option || this.observer) {
                        return;
                    }
                    if (!window.echarts) {
                        this.showData();
                        return;
                    }
                    this.observer = new ResizeObserver(() => {
                        if (!this.clientWidth || !this.clientHeight) {
                            return;
                        }
                        try {
                            if (this.chart) {
                                this.chart.resize();
                            } else {
                                this.chart = window.echarts.init(this, window.siyuan.config.appearance.mode === 1 ? "dark" : undefined);
                                this.chart.setOption(this.option(this));
                            }
                        } catch {
                            this.showData();
                        }
                    });
                    this.observer.observe(this);
                } catch {
                    this.showData();
                }
            }

            refreshColors() {
                if (!this.chart) {
                    return;
                }
                const option = this.option(this);
                // 保留用户已经调整的缩放范围。
                if ("dataZoom" in option) {
                    const {color, series, xAxis, yAxis} = option;
                    this.chart.setOption({color, series, xAxis, yAxis});
                } else {
                    this.chart.setOption(option);
                }
            }

            private showData() {
                this.parentElement?.querySelector("details")?.setAttribute("open", "");
                this.remove();
            }

            disconnectedCallback() {
                this.observer?.disconnect();
                this.observer = undefined;
                if (this.chart) {
                    window.echarts.dispose(this);
                    this.chart = undefined;
                }
            }
        });
    }
    const element = document.createElement(tag) as Plot;
    element.className = "av__chart-plot";
    element.option = option;
    return element;
};

export const renderDatabaseChart = (block: HTMLElement, protyle: IProtyle, data: IAV, cb?: (data: IAV) => void) => {
    const search = block.querySelector<HTMLElement>('[data-type="av-search"]');
    if (deferAvSearchRender(search, () => {
        block.removeAttribute("data-render");
        void avRender(block, protyle, cb);
    })) {
        return;
    }
    const query = search?.textContent || "";
    const isSearching = search === document.activeElement;
    const selection = captureAvSearchSelection(search);
    const view = data.view as IAVTable;
    const lang = window.siyuan.languages;
    const controls = getChartControls(view);
    const editable = !protyle.disabled && !window.siyuan.isPublish && !protyle.options.history?.created && !protyle.options.history?.snapshot;
    const configured = controls.every(control => control.choices.some(choice => choice.value === view.chart[control.key]));
    const points = view.chartPoints || [];
    const cannotShowPie = view.chart.type === "pie" && (points.some(point => point.value < 0) || points.every(point => point.value === 0));
    const focusKey = block.querySelector<HTMLButtonElement>("[data-chart-setting]:focus-visible")?.dataset.chartSetting;
    const menuName = (key: string) => `av-chart-${block.dataset.nodeId}-${data.viewID}-${key}`;
    const sharedMenu = window.siyuan.menus?.menu;
    const openName = sharedMenu && !sharedMenu.element.classList.contains("fn__none") &&
        (isMobile() || (sharedMenu.data instanceof Element && block.contains(sharedMenu.data))) ? sharedMenu.element.dataset.name : undefined;
    const settingsHTML = editable ? controls.map(control => {
        const selected = control.choices.find(choice => choice.value === view.chart[control.key]);
        const value = selected?.label || lang.calcOperatorNone;
        return `<button type="button" class="av__chart-setting block__icon block__icon--show block__icon--touch block__icon--tap"
            data-chart-setting="${control.key}" aria-haspopup="menu" aria-expanded="${openName === menuName(control.key)}" title="${escapeHtmlTextAndAttr(value)}"${control.choices.length ? "" : " disabled"}>
            <span class="av__chart-caption ft__smaller fn__ellipsis">${escapeHtml(control.label)}</span>
            <span class="ft__on-background fn__ellipsis">${escapeHtml(value)}</span>
            <svg aria-hidden="true"><use xlink:href="#iconDown"></use></svg>
        </button>`;
    }).join("") : "";
    const table = configured && points.length ? `<details${cannotShowPie ? " open" : ""}><summary>
        <svg class="b3-list-item__arrow" aria-hidden="true"><use xlink:href="#iconRight"></use></svg>
        <span>${escapeHtml(lang.statistics)}</span>
        </summary>
        <table><thead><tr><th>${escapeHtml(lang.group)}</th><th>${escapeHtml(lang.calc)}</th></tr></thead><tbody></tbody></table></details>` : "";
    const message = !configured ? lang.avChartSelectFields : !points.length ? lang.emptyContent : cannotShowPie ? lang.avChartPieValues : "";
    block.removeAttribute(Constants.ATTRIBUTE_V_SCROLL);
    replaceAVContainer(block, `<div class="av__container fn__block">
        ${genTabHeaderHTML(data, !!query || isSearching, editable, block, false)}
        <div class="av__body av__chart" data-group-id="" data-prevent-swipe="true" contenteditable="false">
            ${settingsHTML ? `<div class="av__chart-settings">${settingsHTML}</div>` : ""}
            ${message ? `<p class="ft__on-surface">${escapeHtml(message)}</p>` : ""}${table}
        </div><div class="av__cursor" contenteditable="true">${Constants.ZWSP}</div></div>`);
    const body = block.querySelector<HTMLElement>(".av__chart");
    const details = body.querySelector("details");
    if (details) {
        const pageSize = 50;
        let page = 0;
        const format = new Intl.NumberFormat(window.siyuan.config.lang, {maximumSignificantDigits: 15});
        if (points.length > pageSize) {
            details.insertAdjacentHTML("beforeend", `<div class="av__chart-pages">
                <button type="button" class="block__icon block__icon--show block__icon--touch block__icon--tap" data-page="-1">${escapeHtml(lang.previousLabel)}</button>
                <span aria-live="polite"></span>
                <button type="button" class="block__icon block__icon--show block__icon--touch block__icon--tap" data-page="1">${escapeHtml(lang.nextLabel)}</button></div>`);
            details.querySelector(".av__chart-pages").addEventListener("click", event => {
                const button = (event.target as Element).closest<HTMLButtonElement>("[data-page]");
                if (button && !button.disabled) {
                    page += Number(button.dataset.page);
                    fillTable();
                }
            });
        }
        const fillTable = () => {
            if (!details.open) {
                return;
            }
            const start = page * pageSize;
            const items = points.slice(start, start + pageSize);
            details.querySelector("tbody").innerHTML = items.map(point => `<tr><td>${escapeHtml(point.name || lang.empty)}</td><td>${format.format(point.value)}</td></tr>`).join("");
            const pages = details.querySelector(".av__chart-pages");
            if (pages) {
                pages.querySelector("span").textContent = `${format.format(start + 1)}–${format.format(start + items.length)} / ${format.format(points.length)}`;
                pages.querySelector<HTMLButtonElement>('[data-page="-1"]').disabled = page === 0;
                pages.querySelector<HTMLButtonElement>('[data-page="1"]').disabled = start + items.length === points.length;
            }
            details.removeEventListener("toggle", fillTable);
        };
        details.addEventListener("toggle", fillTable);
        fillTable();
    }
    if (!message) {
        const group = view.columns.find(column => column.id === view.chart.groupKeyID);
        details.before(createPlot(element => databaseChartOption(view.chart.type, points, view.chart.aggregate, group, element)));
    }
    // 原生控件使用浏览器的遍历和激活行为，外层编辑器不应挪动正文光标。
    const keepControlKey = (event: KeyboardEvent) => {
        if (!event.altKey && !event.ctrlKey && !event.metaKey && ["Tab", "Enter", " "].includes(event.key) &&
            (event.target as Element).closest("button, summary")) {
            event.stopPropagation();
        }
    };
    body.addEventListener("keydown", keepControlKey);
    body.addEventListener("keyup", keepControlKey);
    body.addEventListener("click", event => {
        event.stopPropagation();
        const button = (event.target as Element).closest<HTMLButtonElement>("[data-chart-setting]");
        if (!editable || !button || button.disabled) {
            return;
        }
        const control = controls.find(item => item.key === button.dataset.chartSetting);
        toggleMenu({target: button, build: (_menu, session) => {
            // 移动端收起键盘会重绘编辑器，通过块 ID 找回仍在显示此数据库的载体。
            const getCarrier = () => {
                const owner = !block.isConnected && isMobile() ? window.siyuan.mobile?.editor?.protyle || protyle : protyle;
                const carrier = block.isConnected ? block : owner.wysiwyg?.element.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(block.dataset.nodeId)}"][data-av-id="${CSS.escape(data.id)}"]`);
                return {owner, carrier};
            };
            // 图表和视图标签会阻止点击冒泡，需在捕获阶段收起菜单，并让外部点击自行决定焦点。
            let restoreFocus = true;
            const closeOutside = (click: MouseEvent) => {
                const target = click.target as Node;
                if (!button.contains(target) && !menu.element.contains(target)) {
                    restoreFocus = false;
                    menu.close();
                }
            };
            const menu = new Menu(menuName(control.key), () => {
                window.removeEventListener("click", closeOutside, true);
                const {carrier} = getCarrier();
                const trigger = carrier && getAVData(carrier)?.viewID === data.viewID &&
                    carrier.querySelector<HTMLButtonElement>(`[data-chart-setting="${control.key}"]`);
                if (trigger) {
                    trigger.setAttribute("aria-expanded", "false");
                    if (restoreFocus && !isMobile() && (document.activeElement === document.body || menu.element.contains(document.activeElement))) {
                        trigger.focus({preventScroll: true});
                    }
                }
            });
            control.choices.forEach(({value, label}) => menu.addItem({
                iconHTML: "", label: escapeHtml(label), checked: view.chart[control.key] === value,
                click: () => {
                    const {owner, carrier} = getCarrier();
                    const current = carrier && getAVData(carrier);
                    if (!carrier?.isConnected || owner.disabled || current?.id !== data.id || current.viewID !== data.viewID || current.viewType !== "chart") {
                        return;
                    }
                    const currentView = current.view as IAVTable;
                    const before = currentView.chart;
                    if (before[control.key] === value) {
                        return;
                    }
                    const after = {...before, [control.key]: value};
                    const operation = {action: "setAttrViewChart" as const, avID: data.id, viewID: data.viewID, blockID: block.dataset.nodeId};
                    transaction(owner, [{...operation, data: after}], [{...operation, data: before}]);
                    currentView.chart = after;
                },
            }));
            session.show(() => {
                if (isMobile()) {
                    menu.fullscreen("bottom");
                } else {
                    window.addEventListener("click", closeOutside, true);
                    const rect = button.getBoundingClientRect();
                    menu.open({x: rect.left, y: rect.bottom, h: rect.height, target: button});
                    const item = menu.element.querySelector(".b3-menu__checked")?.closest("button") ||
                        menu.element.querySelector<HTMLButtonElement>(".b3-menu__item");
                    item?.focus();
                }
                button.setAttribute("aria-expanded", "true");
            });
        }});
    });
    block.dataset.render = "true";
    setAVData(block, data);
    bindAvSearch({blockElement: block, query, isSearching, selection, onChange: () => updateSearch(block, protyle)});
    finishAVLocate(block, protyle, data);
    if (focusKey) {
        body.querySelector<HTMLButtonElement>(`[data-chart-setting="${CSS.escape(focusKey)}"]`)?.focus({preventScroll: true});
    }
    cb?.(data);
};
