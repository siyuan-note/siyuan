import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";

const chartCases = async (sources: Record<string, string>) => {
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
    style.textContent = "siyuan-av-chart {display:block;height:220px;width:100%}";
    document.head.append(style);
    const actions: Array<{data: IAVChartSettings; avID: string; blockID: string; viewID: string}> = [];
    let options: IMenu[] = [];
    const noop = () => {};
    let stored: IAV;
    let mobile = false;
    const deps: Record<string, unknown> = {
        "../../../constants": {Constants: {ATTRIBUTE_V_SCROLL: "vscroll", ZWSP: ""}},
        "../../../util/functions": {isMobile: () => mobile},
        "../../../plugin/Menu": {Menu: class {addItem(item: IMenu) { options.push(item); }}},
        "../../../menus/menuToggle": {toggleMenu: ({build}: {build: (menu: unknown, session: {show: () => void}) => void}) => {
            options = []; build({}, {show: noop});
        }},
        "../../../util/escape": {escapeHtml: (value: string) => {
            const span = document.createElement("span"); span.textContent = value; return span.innerHTML;
        }},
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
    const data = {id: "database", viewID: "view", viewType: "chart", view: {
        chart: {type: "bar", groupKeyID: "status", dateUnit: "month", aggregate: "count", numberKeyID: "amount"},
        chartPoints: points, columns: [{id: "status", type: "select", name: "Status"}, {id: "amount", type: "number", name: "Amount"}],
    }} as unknown as IAV;
    const view = data.view as IAVTable;
    const protyle = {options: {}, wysiwyg: {element: document.body}} as IProtyle;
    const draw = () => api.renderDatabaseChart(element, protyle, data);
    const tick = () => new Promise(resolve => setTimeout(resolve, 35));
    draw();
    element.querySelector<HTMLButtonElement>('[data-chart-setting="type"]').click();
    mobile = true;
    window.siyuan.mobile = {editor: {protyle}} as typeof window.siyuan.mobile;
    const replacement = element.cloneNode(false) as HTMLElement;
    element.replaceWith(replacement);
    api.renderDatabaseChart(replacement, protyle, data);
    options[1].click(undefined, undefined);
    replacement.replaceWith(element);
    mobile = false;
    check(actions[0]?.data.type === "line" && actions[1]?.data.type === "bar" && actions.every(action =>
        action.avID === "database" && action.viewID === "view" && action.blockID === "carrier"), "settings and undo target the current view");
    for (const type of ["bar", "line", "pie"] as const) {
        view.chart.type = type;
        draw();
        const plot = element.querySelector<HTMLElement>("siyuan-av-chart");
        for (let i = 0; i < 25 && !plot.querySelector("canvas"); i++) { await tick(); }
        const chartID = plot.getAttribute("_echarts_instance_");
        const instance = window.echarts.getInstanceById(chartID);
        check(instance && instance.getOption().series[0].type === type, type + " canvas");
        if (type === "pie") {
            const option = instance.getOption() as {legend: Array<{show: boolean}>; series: Array<{type: string; label: {position: string}}>};
            check(option.legend[0].show && option.series[0].label.position === "inside", "narrow pie keeps category labels in its legend");
        }
        check(element.querySelectorAll("tbody tr").length === 0, "collapsed table defers rows");
        element.querySelector("details").open = true;
        await tick();
        check(element.querySelector("tbody td").textContent === "<category>" && !element.querySelector("category"), "safe category label");
        plot.remove();
        check(!window.echarts.getInstanceById(chartID), "detached canvas disposed");
    }
    view.chartPoints = Array.from({length: 5000}, (_, i) => ({name: String(i), value: i + 1}));
    const pie = api.databaseChartOption("pie", view.chartPoints).series[0].data as Array<{name: string; value: number}>;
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
    view.chart.groupKeyID = "deleted";
    window.siyuan.isPublish = true;
    draw();
    check(element.textContent.includes(window.siyuan.languages.avChartSelectFields) && !element.querySelector("button"), "missing field in read-only view");
    return "database chart passed";
};

test("database charts render three series, retain undo and dispose canvases", {skip: !canRunBrowser}, async () => {
    const sources = browserSources({chart: "src/protyle/render/av/chart.ts"});
    sources.library = readFileSync("stage/protyle/js/echarts/echarts.min.js", "utf8");
    sources.languages = readFileSync("appearance/langs/en.json", "utf8");
    assert.match(await runBrowserCase(chartCases, sources, "", {width: 360}), /database chart passed/);
});
