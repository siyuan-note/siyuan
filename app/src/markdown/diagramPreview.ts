import {addScriptSync} from "../protyle/util/addScript";

interface Mermaid {
    initialize(options: Record<string, unknown>): void;
    render(id: string, source: string): Promise<{svg: string}>;
}

type DiagramLanguage = "Mermaid" | "Graphviz";

const diagramSizeLimit = 16 * 1024;
let nextDiagramId = 0;
let mermaidQueue: Promise<void> = Promise.resolve();

const mermaidPreview = (cdn: string, source: string, dark: boolean): Promise<string> => {
    const result = mermaidQueue.then(async () => {
        await addScriptSync(cdn + "/diagrams/mermaid.min.js", "markdownMermaidScript");
        const mermaid = (window as Window & {mermaid?: Mermaid}).mermaid;
        if (!mermaid) return "";
        mermaid.initialize({
            startOnLoad: false, securityLevel: "strict", htmlLabels: false, suppressErrorRendering: true,
            theme: dark ? "dark" : "default", maxTextSize: diagramSizeLimit, maxEdges: 256,
            secure: ["secure", "securityLevel", "startOnLoad", "htmlLabels", "maxTextSize", "maxEdges",
                "suppressErrorRendering", "flowchart", "dompurifyConfig", "themeCSS", "themeVariables"],
        });
        const {svg} = await mermaid.render("markdown-diagram-" + ++nextDiagramId, source);
        return svg;
    });
    mermaidQueue = result.then((): void => {}, (): void => {});
    return result;
};

const graphvizPreview = (document: Document, source: string): Promise<string> => new Promise(resolve => {
    const worker = new Worker(new URL("./graphviz-worker.js", document.baseURI));
    const complete = (svg: string) => {
        clearTimeout(timeout);
        worker.terminate();
        resolve(svg);
    };
    const timeout = setTimeout(() => complete(""), 5000);
    worker.addEventListener("message", ({data}) => complete(typeof data === "string" ? data : ""), {once: true});
    worker.addEventListener("error", () => complete(""), {once: true});
    worker.postMessage(source);
});

const diagramImage = (document: Document, svg: string, language: DiagramLanguage): HTMLImageElement | undefined => {
    if (!svg || svg.length > 1024 * 1024) return;
    const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
    const root = parsed.documentElement;
    if (root.localName !== "svg" || root.namespaceURI !== "http://www.w3.org/2000/svg" || parsed.querySelector("parsererror")) return;
    root.querySelectorAll("script, foreignObject, image, a, animate, animateMotion, animateTransform, set").forEach(node => {
        if (node.localName === "a") node.replaceWith(...node.childNodes);
        else node.remove();
    });
    const staticStyle = parsed.createElementNS(root.namespaceURI, "style");
    staticStyle.textContent = "*{animation:none!important;transition:none!important}";
    root.append(staticStyle);
    const image = document.createElement("img");
    image.part.add("image");
    image.alt = language;
    // SVG 仅作为图片读取，不把渲染器返回的节点加入文档。
    image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(root));
    return image;
};

interface DiagramPreview {
    source: string;
    language: DiagramLanguage;
    dark: boolean;
    output?: HTMLElement;
}

export const createMarkdownDiagramPreview = (element: HTMLElement, cdn: string, initialDark: boolean,
    markPreview: (preview: Element) => void) => {
    const previews = new Map<HTMLElement, DiagramPreview>();
    const document = element.ownerDocument;
    let dark = initialDark;
    let queue = Promise.resolve();
    const isCurrent = (code: HTMLElement, preview: DiagramPreview) =>
        element.contains(code) && previews.get(code) === preview && code.textContent.trim() === preview.source;
    const observer = new IntersectionObserver(entries => {
        for (const {target, isIntersecting} of entries) {
            if (!isIntersecting) continue;
            const code = target as HTMLElement;
            observer.unobserve(code);
            const preview = previews.get(code);
            if (!preview) continue;
            queue = queue.then(async () => {
                if (!isCurrent(code, preview)) return;
                const svg = preview.language === "Mermaid" ? await mermaidPreview(cdn, preview.source, preview.dark) :
                    await graphvizPreview(document, preview.source);
                if (!isCurrent(code, preview)) return;
                const image = diagramImage(document, svg, preview.language);
                if (!image) return;
                const output = document.createElement("span");
                output.className = "markdown-diagram";
                output.contentEditable = "false";
                markPreview(output);
                image.addEventListener("load", () => {
                    if (!isCurrent(code, preview)) return;
                    preview.output = output;
                    code.after(output);
                    code.hidden = true;
                }, {once: true});
                output.attachShadow({mode: "closed"}).append(image);
            }).catch((): void => {
                // 图表无法渲染时保留源码。
            });
        }
    }, {rootMargin: "320px"});
    const update = (code: HTMLElement, language: DiagramLanguage) => {
        const source = code.textContent.trim();
        const previous = previews.get(code);
        if (previous?.source === source && previous.dark === dark) return;
        observer.unobserve(code);
        previous?.output?.remove();
        code.hidden = false;
        previews.delete(code);
        if (!source || source.length > diagramSizeLimit) return;
        // 拒绝 Mermaid 的配置指令和外部资源语法，保留图表源码。
        if (language === "Mermaid" && /^(?:---)(?:\s|$)|%%\{|(?:\bimg|["']img["'])\s*:|<\s*(?:image|img)\b|\burl\s*\(|\\/i.test(source)) return;
        previews.set(code, {source, dark, language});
        observer.observe(code);
    };
    const clear = () => {
        observer.disconnect();
        previews.clear();
    };
    return {
        render(preview: HTMLElement, language: DiagramLanguage) {
            for (const [code] of previews) {
                if (element.contains(code)) continue;
                observer.unobserve(code);
                previews.delete(code);
            }
            preview.querySelectorAll<HTMLElement>(".language-" + language.toLowerCase()).forEach(code => update(code, language));
        },
        setTheme(nextDark: boolean) {
            dark = nextDark;
            for (const [code, preview] of [...previews]) if (element.contains(code)) update(code, preview.language);
        },
        reset: clear,
        destroy: clear,
    };
};
