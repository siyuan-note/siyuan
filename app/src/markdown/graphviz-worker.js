/* global Viz */

globalThis.importScripts("./vditor/diagrams/viz.js");

globalThis.addEventListener("message", async ({data}) => {
    if (typeof data !== "string" || data.length > 16 * 1024) return;
    try {
        const renderer = await Viz.instance();
        const svg = renderer.renderString(data, {format: "svg"});
        globalThis.postMessage(svg.length <= 1024 * 1024 ? svg : "");
    } catch {
        globalThis.postMessage("");
    }
}, {once: true});
