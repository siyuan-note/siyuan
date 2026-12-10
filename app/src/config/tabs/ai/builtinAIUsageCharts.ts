import {formatBuiltinAIMoney} from "../../../ai/builtinMoney";
import {loadECharts} from "../../../protyle/util/echarts";
import type {AIBuiltinUsage} from "../../../types/api";
import {escapeHtmlTextAndAttr as escape} from "../../../util/escape";

type UsageDay = AIBuiltinUsage["daily"][number];
type Chart = ReturnType<typeof window.echarts.init>;

export const mountBuiltinAIUsageCharts = (container: HTMLElement) => {
    const lang = window.siyuan.languages;
    const compactCount = new Intl.NumberFormat(undefined, {notation: "compact", maximumFractionDigits: 1});
    const amountAxis = new Intl.NumberFormat(undefined, {maximumFractionDigits: 8});
    const formatCount = (amount: number | null) => amount?.toLocaleString() ?? "—";
    const charts = [{
        label: lang.aiBuiltinCharged,
        color: "--b3-theme-primary",
        value: (day: UsageDay) => Number(day.chargedUnits) / 100000000,
        description: (day: UsageDay) => formatBuiltinAIMoney(day.chargedUnits, true),
        axisLabel: (value: number) => `¥${amountAxis.format(value)}`,
        type: "bar",
    }, {
        label: lang.aiBuiltinRequestCount,
        color: "--b3-font-color6",
        value: (day: UsageDay) => day.requestCount,
        description: (day: UsageDay) => formatCount(day.requestCount),
        axisLabel: (value: number) => compactCount.format(value),
        minInterval: 1,
        type: "line",
    }, {
        label: lang.aiBuiltinVerifiedTokens,
        color: "--b3-font-color3",
        value: (day: UsageDay) => day.totalTokens,
        description: (day: UsageDay) => formatCount(day.totalTokens),
        axisLabel: (value: number) => compactCount.format(value),
        minInterval: 1,
        type: "bar",
    }];
    const section = (label: string) => `<section class="config-items b3-label config-item config-item--last-visible config-ai-wallet__chart-panel">
<h4 class="config-item__main">${escape(label)}</h4>
<div class="config-ai-wallet__chart" aria-hidden="true"></div>
<div class="config-ai-wallet__chart-data" role="list" aria-label="${escape(label)}"></div>
</section>`;
    container.innerHTML = `${section(charts[0].label)}
<div class="config-ai-wallet__chart-grid">${section(charts[1].label)}${section(charts[2].label)}</div>`;
    const elements = Array.from(container.querySelectorAll<HTMLElement>(".config-ai-wallet__chart"));
    const accessibleLists = Array.from(container.querySelectorAll<HTMLElement>(".config-ai-wallet__chart-data"));
    const instances: Chart[] = [];
    const controller = new AbortController();
    let days: UsageDay[] = [];
    let themeFrame = 0;

    const draw = () => {
        if (!window.echarts || !container.isConnected || controller.signal.aborted || !days.length) return;
        const style = getComputedStyle(container);
        const textColor = style.getPropertyValue("--b3-theme-on-surface");
        const lineColor = style.getPropertyValue("--b3-theme-surface-lighter");
        const dates = days.map(day => day.day);
        for (const [index, element] of elements.entries()) {
            if (!element.clientWidth) continue;
            const spec = charts[index];
            const color = style.getPropertyValue(spec.color);
            const instance = instances[index] ??= window.echarts.init(element);
            instance.setOption({
                animation: false,
                grid: {top: 12, bottom: 24, left: 8, right: 10},
                textStyle: {color: textColor, fontFamily: style.fontFamily},
                tooltip: {
                    trigger: "axis", renderMode: "richText", confine: true,
                    backgroundColor: style.getPropertyValue("--b3-theme-background"),
                    borderColor: lineColor, textStyle: {color: textColor},
                    formatter: ([point]: {dataIndex: number}[]) => {
                        const day = days[point?.dataIndex];
                        return day ? `${day.day}\n${spec.label}  ${spec.description(day)}` : "";
                    },
                },
                xAxis: {
                    type: "category", data: dates,
                    axisLabel: {color: textColor, hideOverlap: true, formatter: (date: string) => date.slice(5)},
                    axisLine: {lineStyle: {color: lineColor}},
                    axisTick: {show: false},
                },
                yAxis: {
                    type: "value", splitNumber: 3, minInterval: spec.minInterval,
                    axisLabel: {color: textColor, formatter: spec.axisLabel},
                    splitLine: {lineStyle: {color: lineColor}},
                },
                series: [{
                    type: spec.type, data: days.map(spec.value), itemStyle: {color},
                    ...(spec.type === "line"
                        ? {showSymbol: days.length <= 7, symbolSize: 6, lineStyle: {color}, areaStyle: {color, opacity: 0.14}}
                        : {barMaxWidth: 24}),
                }],
            });
        }
    };
    const resize = new ResizeObserver(() => {
        if (controller.signal.aborted || !container.clientWidth) return;
        if (elements.some((element, index) => element.clientWidth && !instances[index])) draw();
        instances.forEach(chart => chart.resize());
    });
    resize.observe(container);
    const refreshTheme = () => {
        cancelAnimationFrame(themeFrame);
        themeFrame = requestAnimationFrame(draw);
    };
    const theme = new MutationObserver(refreshTheme);
    theme.observe(document.documentElement, {
        attributes: true, attributeFilter: ["data-theme-mode", "data-light-theme", "data-dark-theme", "style"],
    });
    document.addEventListener("load", event => {
        if (event.target instanceof HTMLLinkElement && event.target.rel === "stylesheet") refreshTheme();
    }, {capture: true, signal: controller.signal});

    return {
        update: async (next: UsageDay[]) => {
            days = next;
            container.classList.toggle("fn__none", !days.length);
            if (!days.length) return;
            accessibleLists.forEach((list, index) => {
                list.innerHTML = days.map(day => `<div role="listitem">${escape(`${day.day} · ${charts[index].description(day)}`)}</div>`).join("");
            });
            if (!window.echarts && !await loadECharts()) throw new Error("ECharts unavailable");
            if (days === next) draw();
        },
        destroy: () => {
            controller.abort();
            cancelAnimationFrame(themeFrame);
            resize.disconnect();
            theme.disconnect();
            instances.forEach((_, index) => window.echarts?.dispose(elements[index]));
        },
    };
};
