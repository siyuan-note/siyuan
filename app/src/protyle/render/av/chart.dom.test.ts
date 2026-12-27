import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";

const chartCases = async (sources: Record<string, string>, css: string) => {
    const check = (value: unknown, message: string) => { if (!value) { throw Error(message); } };
    const lib = {exports: {} as typeof window.echarts};
    new Function("module", "exports", sources.library)(lib, lib.exports);
    window.echarts = lib.exports;
    window.siyuan = {config: {lang: "en", appearance: {mode: 0}}, languages: JSON.parse(sources.languages)} as ISiyuan;
    const element = document.createElement("div");
    element.dataset.nodeId = "carrier";
    element.dataset.avId = "database";
    element.style.width = "310px";
    document.body.append(element);
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    const actions: Array<{data: IAVChartSettings; avID: string; blockID: string; viewID: string}> = [];
    let options: IMenu[] = [];
    const noop = () => {};
    const sharedMenu = {
        element: document.createElement("div"), data: undefined as Element, removeCB: undefined as () => void,
        remove() {
            const close = this.removeCB;
            this.removeCB = undefined;
            close?.();
            this.element.classList.add("fn__none");
            this.element.replaceChildren();
            delete this.element.dataset.name;
            this.data = undefined;
            options = [];
        },
        addItem(item: IMenu) {
            options.push(item);
            const button = document.createElement("button");
            button.className = "b3-menu__item";
            button.addEventListener("click", event => {
                item.click(button, event);
                this.remove();
            });
            this.element.append(button);
        },
        popup() { this.element.classList.remove("fn__none"); },
        fullscreen() { this.popup(); },
    };
    document.body.append(sharedMenu.element);
    Object.assign(window.siyuan, {menus: {menu: sharedMenu}});
    const menuToggle = {} as typeof import("../../../menus/menuToggle");
    new Function("exports", sources.menuToggle)(menuToggle);
    const pluginMenu = {} as typeof import("../../../plugin/Menu");
    new Function("exports", "require", sources.menu)(pluginMenu, () => ({closeMenuOverlays: noop}));
    let stored: IAV;
    let mobile = false;
    const escape = {} as typeof import("../../../util/escape");
    new Function("exports", sources.escape)(escape);
    const color = {} as typeof import("../../../util/color");
    new Function("exports", sources.color)(color);
    const deps: Record<string, unknown> = {
        "../../../util/color": color,
        "../../../constants": {Constants: {ATTRIBUTE_V_SCROLL: "vscroll", ZWSP: ""}},
        "../../../util/functions": {isMobile: () => mobile},
        "../../../plugin/Menu": pluginMenu,
        "../../../menus/menuToggle": menuToggle,
        "../../../util/escape": escape,
        "../../util/echarts": {loadECharts: async () => {}},
        "../../wysiwyg/transaction": {transaction: (_p: unknown, next: typeof actions, prev: typeof actions) => actions.push(...next, ...prev)},
        "./capabilities": {isAVDateType: (type: string) => type === "date", isAVSelectType: (type: string) => type === "select"},
        "./container": {replaceAVContainer: (block: HTMLElement, html: string) => { block.innerHTML = html; }},
        "./locate": {finishAVLocate: noop}, "./render": {genTabHeaderHTML: () => "", avRender: noop},
        "./search": {captureAvSearchSelection: noop, deferAvSearchRender: () => false, bindAvSearch: noop},
        "./virtualScroll": {getAVData: () => stored, setAVData: (_block: HTMLElement, value: IAV) => { stored = value; }},
    };
    const api = {} as typeof import("./chart");
    new Function("exports", "require", sources.chart)(api, (name: string) => deps[name]);
    const points = [{name: "<category>", value: 2}, {name: "", value: 0}];
    const fieldName = 'A long <field> with "quotes" & other characters';
    const data = {id: "database", viewID: "view", viewType: "chart", view: {
        chart: {type: "bar", groupKeyID: "status", dateUnit: "month", aggregate: "count", numberKeyID: "amount"},
        chartPoints: points, columns: [{id: "status", type: "select", name: fieldName}, {id: "amount", type: "number", name: "Amount"}],
    }} as unknown as IAV;
    const view = data.view as IAVTable;
    const protyle = {options: {}, wysiwyg: {element: document.body}} as IProtyle;
    const draw = () => api.renderDatabaseChart(element, protyle, data);
    const tick = () => new Promise(resolve => setTimeout(resolve, 35));
    draw();
    const group = element.querySelector<HTMLButtonElement>('[data-chart-setting="groupKeyID"]');
    check(group.title === fieldName && group.textContent.includes(fieldName) && !group.querySelector("field"), "full field name survives in label and tooltip");
    check(group.getAttribute("aria-haspopup") === "menu" && group.getAttribute("aria-expanded") === "false" &&
        group.querySelector("svg")?.getAttribute("aria-hidden") === "true", "selector exposes its closed menu and hides its decorative arrow");
    const value = group.querySelector<HTMLElement>(".ft__on-background");
    element.style.fontSize = "24px";
    check(getComputedStyle(value).fontSize === "14px" &&
        getComputedStyle(group.querySelector(".av__chart-caption")).fontSize === "12px", "chart controls follow the UI size, independent of editor text");
    element.style.fontSize = "";
    check(value.scrollWidth > value.clientWidth && getComputedStyle(value).whiteSpace === "nowrap", "long field stays on one line beside its arrow");
    for (const type of ["keydown", "keyup"]) {
        const editorKey = (event: Event) => event.preventDefault();
        element.addEventListener(type, editorKey);
        for (const key of ["Tab", "Enter", " "]) {
            check(group.dispatchEvent(new KeyboardEvent(type, {key, bubbles: true, cancelable: true})), key + " keeps its native button action");
        }
        element.removeEventListener(type, editorKey);
    }
    const caption = element.querySelector<HTMLElement>('[data-chart-setting="type"] .av__chart-caption');
    const aggregate = element.querySelector<HTMLButtonElement>('[data-chart-setting="aggregate"]');
    const visible = () => !sharedMenu.element.classList.contains("fn__none");
    group.click();
    sharedMenu.element.click();
    check(visible() && group.getAttribute("aria-expanded") === "true", "clicking the menu background keeps it open");
    element.querySelector<HTMLElement>(".av__chart").click();
    check(!visible() && group.getAttribute("aria-expanded") === "false" && document.activeElement !== group,
        "chart background dismisses the menu without focusing its trigger");
    caption.click();
    caption.click();
    check(!visible(), "clicking the trigger caption again closes the menu");
    group.click();
    sharedMenu.element.querySelector("button").click();
    check(!visible() && document.activeElement === group, "choosing the current item restores focus to the trigger");
    group.click();
    aggregate.click();
    check(visible() && group.getAttribute("aria-expanded") === "false" && aggregate.getAttribute("aria-expanded") === "true",
        "another setting opens immediately");
    const tab = document.createElement("button");
    element.prepend(tab);
    let closedBeforeSwitch = false;
    tab.addEventListener("click", event => {
        event.stopPropagation();
        closedBeforeSwitch = !visible();
    });
    tab.click();
    tab.remove();
    check(closedBeforeSwitch && aggregate.getAttribute("aria-expanded") === "false" && !actions.length,
        "view switch dismisses the menu before replacing the chart without editing settings");
    sharedMenu.popup();
    element.click();
    check(visible(), "a closed chart menu cannot dismiss a subsequent shared menu");
    sharedMenu.remove();
    mobile = true;
    caption.click();
    check(options.length === 3 && options[0].checked, "clicking the caption opens the menu at the selected chart type");
    element.click();
    check(visible(), "the mobile sheet handles its own dismissal");
    window.siyuan.mobile = {editor: {protyle}} as typeof window.siyuan.mobile;
    const replacement = element.cloneNode(false) as HTMLElement;
    element.replaceWith(replacement);
    api.renderDatabaseChart(replacement, protyle, data);
    const replacementButton = replacement.querySelector<HTMLButtonElement>('[data-chart-setting="type"]');
    check(replacementButton.getAttribute("aria-expanded") === "true", "mobile redraw retains the open menu state");
    sharedMenu.element.querySelectorAll("button")[1].click();
    check(replacementButton.getAttribute("aria-expanded") === "false", "closing the sheet updates the replacement control");
    replacement.replaceWith(element);
    mobile = false;
    check(actions[0]?.data.type === "line" && actions[1]?.data.type === "bar" && actions.every(action =>
        action.avID === "database" && action.viewID === "view" && action.blockID === "carrier"), "settings and undo target the current view");
    for (const type of ["bar", "line", "pie"] as const) {
        view.chart.type = type;
        draw();
        const plot = element.querySelector<HTMLElement & {refreshColors: () => void}>("siyuan-av-chart");
        for (let i = 0; i < 25 && !plot.querySelector("canvas"); i++) { await tick(); }
        const chartID = plot.getAttribute("_echarts_instance_");
        const instance = window.echarts.getInstanceById(chartID);
        check(instance && instance.getOption().series[0].type === type, type + " canvas");
        plot.style.setProperty("--b3-av-chart-colors", "#426699 #559988");
        plot.refreshColors();
        const refreshed = instance.getOption();
        check("color" in refreshed && Array.isArray(refreshed.color) && refreshed.color[0] === "#426699",
            type + " reads the new palette after the stylesheet loads");
        if (type === "pie") {
            const option = instance.getOption() as {legend: Array<{show: boolean}>; series: Array<{type: string; label: {position: string}}>};
            check(option.legend[0].show && option.series[0].label.position === "inside", "narrow pie keeps category labels in its legend");
        }
        check(element.querySelectorAll("tbody tr").length === 0, "collapsed table defers rows");
        const summary = element.querySelector("summary");
        const arrow = summary.querySelector("svg");
        check(arrow?.getAttribute("aria-hidden") === "true" &&
            arrow.querySelector("use")?.getAttribute("xlink:href") === "#iconRight", "statistics uses the shared disclosure arrow");
        check(getComputedStyle(summary).listStyleType === "none" && getComputedStyle(arrow).transform === "none", "collapsed statistics shows only the right-facing arrow");
        summary.click();
        await tick();
        check(element.querySelector("tbody td").textContent === "<category>" && !element.querySelector("category"), "safe category label");
        arrow.getAnimations().forEach(animation => animation.finish());
        check(new DOMMatrix(getComputedStyle(arrow).transform).b === 1, "expanded statistics points the arrow down");
        summary.click();
        check(!element.querySelector("details").open, "clicking the summary again collapses statistics");
        plot.remove();
        check(!window.echarts.getInstanceById(chartID), "detached canvas disposed");
    }
    view.chartPoints = Array.from({length: 5000}, (_, i) => ({name: String(i), value: i + 1}));
    const category = {type: "select", options: [{name: "<category>", color: "4", resolvedColor: {
        light: {color: "#006600", backgroundColor: "#00cc00"}, dark: {color: "rgb(102, 204, 102)", backgroundColor: "#003300"},
    }}]} as IAVColumn;
    const colored = api.databaseChartOption("pie", points, "sum", category);
    if (!("legend" in colored)) {
        throw Error("missing pie");
    }
    const slice = colored.series[0].data[0];
    check(slice.itemStyle.color === "rgb(0,143,0)" && slice.value === 1, "category colors use the custom light pair");
    check(colored.tooltip.formatter({dataIndex: 0, percent: 100}).includes("2  100%"), "pie tips show original, unscaled values");
    window.siyuan.config.appearance.mode = 1;
    const dark = api.databaseChartOption("pie", points, "sum", category);
    check("legend" in dark && dark.series[0].data[0].itemStyle.color === "rgb(61,143,61)", "custom dark category colors");
    window.siyuan.config.appearance.mode = 0;
    const dates = [{name: "2026-12-02", value: 1}, {name: "2026-12-31", value: 7}];
    const line = api.databaseChartOption("line", dates, "sum", {type: "date"});
    check("xAxis" in line && line.xAxis.axisLabel.formatter(dates[1].name) === "12-31" &&
        line.xAxis.data[1] === dates[1].name, "short date ticks retain full dates for tips");
    const years = api.databaseChartOption("line", [...dates, {name: "2027-01-01", value: 2}], "sum", {type: "date"});
    check("xAxis" in years && years.xAxis.axisLabel.formatter(dates[1].name) === "2026-12-31", "cross-year dates keep years");
    const manyGroups = api.databaseChartOption("pie", view.chartPoints);
    check("legend" in manyGroups && manyGroups.legend.show && !manyGroups.media.length, "many groups use a scrolling legend at desktop widths");
    const pie = manyGroups.series[0].data as Array<{name: string; value: number}>;
    check(pie.length === 24 && Math.abs(pie.reduce((sum, item) => sum + item.value, 0) - 2500.5) < 1e-8, "pie preserves proportions of all groups");
    const top = Array.from({length: 23}, (_, i) => ({name: String(i), value: 10, samples: 1}));
    const means = api.databaseChartOption("pie", [...top, {name: "A", value: 8, samples: 3}, {name: "B", value: 0, samples: 1}], "average");
    check(Math.abs((means.series[0].data[23] as {value: number}).value - 0.6) < 1e-12, "remaining groups use the mean of the contributing values");
    const huge = api.databaseChartOption("pie", Array.from({length: 25}, (_, i) => ({name: String(i), value: Number.MAX_VALUE})), "sum");
    check((huge.series[0].data[23] as {value: number}).value === 2 && (huge.series[0].data[0] as {value: number}).value === 1, "finite weights keep the full pie representable");
    const bars = api.databaseChartOption("bar", view.chartPoints);
    check("dataZoom" in bars && bars.dataZoom[0].endValue === 39, "many categories start in a readable window");
    draw();
    element.querySelector("details").open = true;
    await tick();
    check(element.querySelectorAll("tbody tr").length === 50, "table renders one page");
    element.querySelector<HTMLButtonElement>('[data-page="1"]').click();
    check(element.querySelector("tbody td").textContent === "50", "next page shows the next buckets");
    view.chartPoints = [{name: "Negative", value: -2}];
    draw();
    check(!element.querySelector("canvas") && element.querySelector("details").open && element.querySelector("tbody td"), "signed pie values use table");
    view.chartPoints = [];
    draw();
    check(element.textContent.includes(window.siyuan.languages.emptyContent), "empty result");
    view.columns = [];
    draw();
    const disabled = element.querySelector<HTMLButtonElement>('[data-chart-setting="groupKeyID"]');
    const previousOptions = options;
    disabled.querySelector("span").dispatchEvent(new MouseEvent("click", {bubbles: true}));
    check(disabled.disabled && options === previousOptions, "a disabled selector's caption cannot open a menu");
    view.chart.groupKeyID = "deleted";
    window.siyuan.isPublish = true;
    draw();
    check(element.textContent.includes(window.siyuan.languages.avChartSelectFields) && !element.querySelector("button"), "missing field in read-only view");
    return "database chart passed";
};

test("database charts dismiss settings menus, render three series, retain undo and dispose canvases", {skip: !canRunBrowser}, async () => {
    const sources = browserSources({
        chart: "src/protyle/render/av/chart.ts", escape: "src/util/escape.ts", color: "src/util/color.ts",
        menu: "src/plugin/Menu.ts", menuToggle: "src/menus/menuToggle.ts",
    });
    sources.library = readFileSync("stage/protyle/js/echarts/echarts.min.js", "utf8");
    sources.languages = readFileSync("appearance/langs/en.json", "utf8");
    const css = compile("src/assets/scss/mobile.scss", {logger: Logger.silent}).css;
    assert.match(await runBrowserCase(chartCases, sources, css, {width: 360}), /database chart passed/);
});
