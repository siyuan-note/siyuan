import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {promisify} from "node:util";
import test from "node:test";
import {createSourceFile, isClassDeclaration, isPropertyDeclaration, isVariableStatement, ScriptTarget, transpileModule} from "typescript";

const compile = (text: string) => transpileModule(text.replace(/^export /gm, ""), {
    compilerOptions: {target: ScriptTarget.ES2021},
}).outputText;

const extract = (file: string, names: string[]) => {
    const source = createSourceFile(file, readFileSync(path.join(__dirname, file), "utf8"), ScriptTarget.Latest, true);
    const declarations = source.statements.filter(statement => isVariableStatement(statement) &&
        statement.declarationList.declarations.some(declaration => names.includes(declaration.name.getText(source))));
    assert.equal(declarations.length, names.length);
    return compile(declarations.map(declaration => declaration.getText(source)).join("\n"));
};

const cases = async (source: string, css: string, formulas: string[]) => {
    const check = require("node:assert/strict");
    const requests: {url: string, data: Record<string, string>}[] = [];
    const dependencies = {
        isFoldedRenderContent: () => false,
        fetchPost: (url: string, data: Record<string, string>) => requests.push({url, data}),
        fetchSyncPost: () => check.fail("Preview requested database data"),
        genEmbedRenderFrame: () => {},
        isEncryptedBox: () => false,
        hasClosestByClassName: (element: HTMLElement, name: string) => element.closest(`.${name}`),
        mathRender: (): undefined => undefined,
    };
    const api = new Function(...Object.keys(dependencies), source + "; return {customBlockRender, " +
        "registerCustomBlockRoot, setCustomBlockRootReady, unregisterCustomBlockRoot, activateCustomBlockPlugin, " +
        "deactivateCustomBlockPlugin, htmlRender, blockRender, avRender, getAVElements, getCell, getTableNode, " +
        "TablePreviewControl, MindmapPreviewView, refreshChartTheme, getAVRichTextUnsupportedPasteBlocks};")(...Object.values(dependencies));
    const root = document.createElement("div");
    root.className = "protyle-wysiwyg";
    document.body.append(root);
    const protyle = {wysiwyg: {element: root}, block: {rootID: "document"}};
    const block = (type: string, html = "") => {
        const element = document.createElement("div");
        element.dataset.type = type;
        element.dataset.nodeId = type;
        element.innerHTML = html;
        root.append(element);
        return element;
    };
    const preview = (element: HTMLElement) => {
        const clone = element.cloneNode(true) as HTMLElement;
        clone.classList.add("mindmap-view__preview-block");
        clone.removeAttribute("data-node-id");
        root.append(clone);
        return clone;
    };
    let sourceSetter: (content: string) => boolean;
    let renders = 0;
    const updates: string[] = [];
    window.siyuan = {
        languages: new Proxy({}, {get: (_target, key) => String(key)}),
        config: {editor: {embedBlockBreadcrumb: false, headingEmbedMode: 0}, appearance: {mode: 1}},
        ws: {app: {plugins: [{name: "preview-test", customBlockRenders: {test: {
            render: (options: {element: HTMLElement, setContent: (content: string) => boolean}) => {
                renders++;
                sourceSetter = options.setContent;
                options.element.innerHTML = "<button>Plugin control</button>";
            },
        }}}]}},
    } as unknown as typeof window.siyuan;
    const custom = block("NodeCustomBlock");
    custom.dataset.info = "preview-test/test";
    custom.dataset.content = "Preserve plugin content";
    api.registerCustomBlockRoot(root, {disabled: () => false, update: (element: HTMLElement) => {
        updates.push(element.dataset.nodeId);
    }});
    api.setCustomBlockRootReady(root, true);
    api.activateCustomBlockPlugin("preview-test");
    check.equal(renders, 1);
    const customPreview = preview(custom);
    await new Promise(resolve => setTimeout(resolve, 0));
    api.customBlockRender(root);
    check.equal(renders, 1, "plugin lifecycle observers cannot mount a writable preview");
    check.equal(customPreview.textContent, "Preserve plugin content");
    check.equal(customPreview.querySelector("button"), null);
    check.equal(sourceSetter("Source can still change"), true);
    await Promise.resolve();
    check.deepEqual(updates, ["NodeCustomBlock"]);
    check.equal(custom.dataset.content, "Source can still change");
    // 已排队的插件回调也重新确认容器归属。
    check.equal(sourceSetter("Queued change"), true);
    custom.classList.add("mindmap-view__preview-block");
    await Promise.resolve();
    check.equal(sourceSetter("Detached identity"), false);
    check.equal(updates.length, 1);
    check.equal(custom.dataset.content, "Source can still change");
    api.deactivateCustomBlockPlugin("preview-test");
    api.unregisterCustomBlockRoot(root);

    const html = block("NodeHTMLBlock", '<div class="protyle-icons"><span></span><span></span></div><div>HTML</div>');
    const htmlPreview = preview(html);
    htmlPreview.querySelector(".protyle-icons").remove();
    api.htmlRender(root);
    check.equal(html.firstElementChild.firstElementChild.getAttribute("aria-label"), "edit");
    check.equal(htmlPreview.textContent, "HTML");
    api.htmlRender(htmlPreview);

    const embed = block("NodeBlockQueryEmbed");
    embed.dataset.content = "select * from blocks limit 1";
    const embedPreview = preview(embed);
    api.blockRender(protyle, root);
    api.blockRender(protyle, embedPreview);
    check.equal(requests.length, 1);
    check.equal(requests[0].data.embedBlockID, "NodeBlockQueryEmbed");
    const database = block("NodeAttributeView", "<div>Database</div>");
    database.className = "av";
    database.dataset.avId = "database";
    const databasePreview = preview(database);
    database.dataset.render = "true";
    await api.avRender(root, protyle);
    await api.avRender(databasePreview, protyle);
    check.deepEqual(api.getAVElements(protyle, "database"), [database], "database refresh excludes preview copies");

    const chart = block("NodeCodeBlock", '<div _echarts_instance_="source-instance"><canvas></canvas></div>');
    chart.dataset.subtype = "echarts";
    preview(chart);
    const disposedCharts: Element[] = [];
    const chartThemes: string[] = [];
    const chartIDs: string[] = [];
    window.echarts = {
        dispose: (element: Element) => disposedCharts.push(element),
        getInstanceById: (id: string) => {
            chartIDs.push(id);
            return {setTheme: (theme: string) => chartThemes.push(theme)};
        },
    } as unknown as typeof window.echarts;
    api.refreshChartTheme(root);
    check.deepEqual(disposedCharts, [], "theme changes preserve the source instance");
    check.deepEqual(chartIDs, ["source-instance"], "theme changes exclude preview copies");
    check.deepEqual(chartThemes, ["dark"]);

    const table = block("NodeTable", "<div><table><tbody><tr><td>Cell</td></tr></tbody></table>" +
        '<div class="protyle-action__table"></div></div>');
    table.setAttribute("custom-pinthead", "true");
    table.setAttribute("custom-sy-table-height", "120px");
    const tablePreview = preview(table);
    const cell = table.querySelector("td");
    check.equal(api.getCell(cell.firstChild), cell);
    check.equal(api.getTableNode(cell), table);
    check.equal(api.getCell(tablePreview.querySelector("td")), undefined);
    check.equal(api.getTableNode(tablePreview.querySelector("td")), undefined);
    const previewHost = document.createElement("div");
    root.append(previewHost);
    previewHost.append(tablePreview);
    const controls = Object.assign(new api.TablePreviewControl(), {
        wysiwygElement: previewHost, pinnedTableActions: new Set(), pinnedTableResizeTargets: new Set(),
        pinnedTableResizeObserver: {observe: () => check.fail("Preview registered a pinned table control")},
        getTableGridRect: () => check.fail("Preview registered table resize handles"),
    });
    check.equal(controls.getEdgeHover(0, 0), undefined);
    controls.renderPinnedTableFrames();
    check.equal((tablePreview.firstElementChild as HTMLElement).style.getPropertyValue("--b3-table-max-height"), "120px");
    check.equal(controls.pinnedTableActions.size, 0);

    // 表格单元格的列表标记属于只读内容，预览保留序号、圆点和任务状态。
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    const richTable = block("NodeTable", '<table><tbody><tr><td><div class="table__cell-rich">' +
        '<div class="list" data-type="NodeList" data-table-cell-node>' +
        ["o", "u", "t"].map((type, index) => `<div class="li" data-type="NodeListItem" data-subtype="${type}" data-table-cell-node>` +
            `<div class="protyle-action${type === "o" ? " protyle-action--order" : type === "t" ? " protyle-action--task" : ""}" draggable="true">` +
            (type === "o" ? "1." : `<svg><use href="#${type === "u" ? "iconDot" : "iconCheck"}"></use></svg>`) +
            `</div><div class="p" data-type="NodeParagraph" data-table-cell-node><div data-table-cell-content>Item ${index}</div>` +
            '<div class="protyle-attr"></div></div><div class="protyle-attr"></div></div>').join("") +
        '</div><span data-type="img" class="img img--select img--drag"><span class="protyle-image-container protyle-image-container--compact" style="width: 180px;">' +
        '<img src="assets/image.png" alt="description"><span class="protyle-image-resize" style="width: 0px; height: 0px;">' +
        '<span class="protyle-block-resize touch-resize-active" data-resize-axis="both"></span></span></span>' +
        '<span class="protyle-action">Image controls</span></span>' +
        '</div></td></tr></tbody></table><div class="protyle-action__table"></div>');
    const originalTable = richTable.outerHTML;
    const map = document.createElement("div");
    map.className = "mindmap-view";
    map.innerHTML = '<div class="mindmap-view__node"><div class="mindmap-view__content"></div>' +
        '<button class="mindmap-view__fold"><span></span></button></div>';
    root.append(map);
    const nodeElement = map.firstElementChild;
    const node = {id: "table-node", children: [] as unknown[], contentBlocks: [richTable], virtual: false};
    const model = {root: node, nodes: new Map([[node.id, node]]), metadata: {
        nodes: {} as Record<string, {width?: number}>, relations: [] as {id: string}[],
    }};
    const view = Object.assign(new api.MindmapPreviewView(), {
        options: {host: map}, viewport: document.createElement("div"), persistedLocked: false,
        nodeElements: new Map([[node.id, nodeElement]]), folded: new Map(), selectedIds: new Set(),
        relationRoutes: new Map(), fallbackRoutes: new Set(), anchorFallbackRoutes: new Set(),
        renderTask: () => {}, destroyContentViews: () => {},
        label: (key: string) => key, updateRelations: () => {}, updateSummaries: () => {},
        updateSelection: () => {}, renderInspector: () => {}, refreshLayout: () => {},
    });
    view.update(model);
    const richPreview = map.querySelector(".table__cell-rich");
    check.equal(richPreview.querySelectorAll(".li > .protyle-action").length, 3);
    check.equal(richPreview.querySelector(".protyle-action--order").textContent, "1.");
    check.equal(richPreview.querySelector(".protyle-action--task use").getAttribute("href"), "#iconCheck");
    check.equal(map.querySelector(".img .protyle-action, .protyle-attr, .protyle-action__table"), null);
    check.equal(map.querySelector(".protyle-image-resize, .protyle-block-resize, .img--select, .img--drag, .protyle-image-container--compact"), null,
        "image previews never retain hidden-source handles or selection states");
    check.equal(map.querySelector(".img img").getAttribute("src"), "assets/image.png");
    check.equal((map.querySelector(".img img").parentElement as HTMLElement).style.width, "180px");
    check.equal(map.querySelector("[data-node-id], [draggable], [contenteditable]"), null);
    check.equal(richTable.outerHTML, originalTable, "preview rendering leaves the source table intact");
    for (const size of [16, 32]) {
        map.style.fontSize = `${size}px`;
        for (const item of richPreview.querySelectorAll<HTMLElement>(".li")) {
            const action = item.querySelector(".protyle-action");
            const text = item.querySelector("[data-table-cell-content]");
            check.equal(getComputedStyle(action).position, "absolute");
            check.ok(action.getBoundingClientRect().left >= item.getBoundingClientRect().left - 1);
            check.ok(action.getBoundingClientRect().right <= text.getBoundingClientRect().left + 1,
                "list markers keep their shared indentation at large editor fonts");
        }
    }
    // 使用真实 KaTeX 排版，检查占位换行、分式、长公式和节点宽度恢复。
    const paragraph = document.createElement("div");
    paragraph.className = "p";
    paragraph.dataset.type = "NodeParagraph";
    paragraph.dataset.nodeId = "formula";
    node.contentBlocks = [paragraph];
    for (const formula of formulas) {
        paragraph.innerHTML = '<div spellcheck="false"><span data-type="inline-math" data-subtype="math" ' +
            'data-render="true">' + formula + "</span>\n</div>";
        const original = paragraph.outerHTML;
        view.update(model);
        const text = map.querySelector<HTMLElement>(".mindmap-view__text");
        check.equal(text.classList.contains("mindmap-view__text--trailing-newline"), false);
        check.equal(text.lastChild.nodeType, Node.ELEMENT_NODE);
        const math = text.querySelector<HTMLElement>('[data-type="inline-math"]');
        check.ok(math.getBoundingClientRect().right <= nodeElement.getBoundingClientRect().right);
        const narrowHeight = nodeElement.getBoundingClientRect().height;
        const naturalWidth = math.scrollWidth;
        model.metadata.nodes[node.id] = {width: 1000};
        view.update(model);
        const wideMath = map.querySelector<HTMLElement>('[data-type="inline-math"]');
        check.equal(nodeElement.getBoundingClientRect().width, 1000);
        check.ok(wideMath.scrollWidth <= wideMath.clientWidth + 1, "widening removes formula scrolling");
        check.ok(nodeElement.getBoundingClientRect().height <= narrowHeight + 1, "formula never splits into separate lines");
        check.ok(wideMath.getBoundingClientRect().width <= naturalWidth + 1,
            `formula keeps its natural width: ${wideMath.getBoundingClientRect().width} / ${naturalWidth}`);
        check.equal(paragraph.outerHTML, original, "formula preview leaves source and caret marker intact");
        model.metadata.nodes[node.id] = {width: 0};
        view.update(model);
        check.ok(nodeElement.getBoundingClientRect().width <= 300, "reset restores automatic sizing");
    }
    for (const html of ["Plain text\n", '<span data-type="inline-math">x</span>\n\n',
        '<span data-type="inline-math">x</span>\nNext line']) {
        paragraph.innerHTML = `<div spellcheck="false">${html}</div>`;
        view.update(model);
        check.equal(map.querySelector(".mindmap-view__text").innerHTML, html, "real line breaks survive the preview");
    }
    // 高亮代码末尾保留换行，切换到编辑器后不应增加或减少一行。
    const code = document.createElement("div");
    code.className = "code-block";
    code.dataset.type = "NodeCodeBlock";
    code.dataset.nodeId = "code";
    node.contentBlocks = [code];
    for (const mobile of [false, true]) {
        document.body.className = mobile ? "body--android" : "body--windows";
        for (const fontSize of [16, 32]) {
            map.style.fontSize = `${fontSize}px`;
            for (const text of ["line\n", "line\nsecond\n", "line\n\n"]) {
                code.innerHTML = '<div class="protyle-action"><span>text</span></div>' +
                    '<div class="hljs" style="display:block"><div class="fn__none"></div>' +
                    `<div contenteditable="true" spellcheck="false" style="white-space:pre">${text}</div></div>`;
                const original = code.outerHTML;
                view.update(model);
                const content = view.getContentHost(node.id);
                const preview = content.innerHTML;
                const previewHeight = nodeElement.getBoundingClientRect().height;
                content.classList.add("mindmap-view__editor", "protyle");
                content.innerHTML = '<div class="protyle-content"><div class="protyle-wysiwyg" spellcheck="false">' +
                    code.outerHTML + "</div></div>";
                check.ok(Math.abs(nodeElement.getBoundingClientRect().height - previewHeight) < 0.1,
                    `code preview and editor keep equal heights: ${JSON.stringify({mobile, fontSize, text})}`);
                content.classList.remove("mindmap-view__editor", "protyle");
                content.innerHTML = preview;
                check.equal(code.outerHTML, original, "code sizing never rewrites source content");
            }
        }
    }
    style.remove();

    // 脑图预览保留复杂块，数据库和表格单元格仍按原有规则拒绝这些块。
    const types = ["NodeTable", "NodeAttributeView", "NodeBlockQueryEmbed", "NodeCustomBlock", "NodeHTMLBlock",
        "NodeIFrame", "NodeWidget", "NodeVideo", "NodeAudio", "NodeCallout", "NodeSuperBlock", "NodeTabs"];
    for (const type of types) {
        const item = block("NodeListItem");
        item.innerHTML = `<div data-node-id="special" data-type="${type}" data-content="raw source">Keep content</div>`;
        const original = item.outerHTML;
        check.ok(api.getAVRichTextUnsupportedPasteBlocks(item.innerHTML, true).length, type);
        check.equal(item.outerHTML, original, type);
    }
    check.deepEqual(api.getAVRichTextUnsupportedPasteBlocks('<div data-type="NodeParagraph"><img src="asset.png"></div>', true), []);
    for (const type of ["NodeParagraph", "NodeBlockquote", "NodeMathBlock"]) {
        check.deepEqual(api.getAVRichTextUnsupportedPasteBlocks(`<div data-type="${type}">Content</div>`, true), []);
    }
    for (const language of ["go", "mermaid", "echarts", "abc", "plantuml", "graphviz", "flowchart"]) {
        const unsupported = api.getAVRichTextUnsupportedPasteBlocks(
            `<div data-type="NodeCodeBlock" data-subtype="${language}">Code</div>`, true);
        check.equal(unsupported.length, language === "go" ? 0 : 1, language);
    }
    root.remove();
    return "Special block previews passed";
};

test("special block previews cannot acquire document writes or lose unsupported source content", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 20000,
}, async () => {
    const tableSource = createSourceFile("tableControl.ts", readFileSync(path.join(__dirname,
        "../../util/tableControl.ts"), "utf8"), ScriptTarget.Latest, true);
    const constantsSource = createSourceFile("constants.ts", readFileSync(path.join(__dirname,
        "../../../constants.ts"), "utf8"), ScriptTarget.Latest, true);
    const tableHeightAttribute = constantsSource.statements.find(isClassDeclaration).members.find(member =>
        isPropertyDeclaration(member) && member.name.getText(constantsSource) === "CUSTOM_SY_TABLE_HEIGHT");
    assert.ok(isPropertyDeclaration(tableHeightAttribute) && tableHeightAttribute.initializer);
    const tableClass = tableSource.statements.find(isClassDeclaration);
    const methods = tableClass.members.filter(member => ["getEdgeHover", "renderPinnedTableFrames"]
        .includes(member.name?.getText(tableSource)));
    assert.equal(methods.length, 2);
    const viewSource = createSourceFile("view.ts", readFileSync(path.join(__dirname, "view.ts"), "utf8"), ScriptTarget.Latest, true);
    const viewClass = viewSource.statements.find(isClassDeclaration);
    const viewMethods = viewClass.members.filter(member => ["update", "updateColors", "getContentHost"].includes(member.name?.getText(viewSource)));
    assert.equal(viewMethods.length, 3);
    const katexDirectory = path.resolve(__dirname, "../../../../stage/protyle/js/katex");
    const katex = require(path.join(katexDirectory, "katex.min.js"));
    const formulas = ["x", "\\frac{y}{x}", "AAA=" + "A".repeat(40)].map(value =>
        katex.renderToString(value, {output: "html"}));
    const css = readFileSync(path.join(katexDirectory, "katex.min.css"), "utf8") + require("sass").compile(path.resolve(__dirname, "../../../assets/scss/base.scss"), {
        logger: require("sass").Logger.silent,
    }).css;
    const source = compile(readFileSync(path.join(__dirname, "../../../plugin/customBlockRender.ts"), "utf8")) +
        extract("../htmlRender.ts", ["htmlRender"]) + compile(readFileSync(path.join(__dirname, "../embedBreadcrumb.ts"), "utf8")) +
        extract("../blockRender.ts", ["blockRender"]) +
        extract("../chartRender.ts", ["refreshChartTheme"]) +
        extract("../av/host.ts", ["relationHosts", "getAVRelationHost"]) +
        extract("../av/render.ts", ["avRender", "getAVElements"]) +
        extract("../../util/tableVirtualizationDOM.ts", ["TABLE_VIRTUAL_ID", "TABLE_VIRTUAL_ROWS"]) +
        extract("../../util/tableResize.ts", ["TABLE_ADD_CONTROL_THICKNESS", "getTableAddControlBounds"]) +
        compile(`const Constants = {CUSTOM_SY_TABLE_HEIGHT: ${tableHeightAttribute.initializer.getText(constantsSource)}};`) +
        extract("../../util/tableHeight.ts", ["TABLE_MIN_HEIGHT", "heightAttribute", "heightProperty",
            "normalizeTableHeight", "getStoredTableHeight", "getCSSHeight", "applyTableHeight"]) +
        extract("../../util/tableControl.ts", ["scrollableTableSelector", "TABLE_EDGE_CONTROL_TRIGGER_SIZE", "getCell", "getTableNode"]) +
        compile(`class TablePreviewControl {${methods.map(method => method.getText(tableSource)).join("\n")}}`) +
        compile(readFileSync(path.join(__dirname, "appearance.ts"), "utf8")
            .replace(/^import [\s\S]*?;\r?\n/gm, "").replace(/^export /gm, "")) +
        compile(`class MindmapPreviewView {${viewMethods.map(method => method.getText(viewSource)).join("\n")}}`) +
        extract("../av/richText.ts", ["ALLOWED_BLOCK_TYPES", "isSupportedAVRichTextBlock", "getAVRichTextUnsupportedPasteBlocks"]) +
        extract("../av/richTextValue.ts", ["EXECUTABLE_CODE_LANGUAGES", "isAVRichTextExecutableCodeLanguage"]);
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-mindmap-preview-"));
    const script = path.join(temporary, "run.cjs");
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false}});
    try {
        await win.loadURL("data:text/html,<html><body></body></html>");
        await win.webContents.executeJavaScript("window.Lute = {UnEscapeHTMLStr: value => value}; void 0;");
        console.log(await win.webContents.executeJavaScript(${JSON.stringify(
        `const __name = value => value; (${cases.toString()})(${JSON.stringify(source)}, ${JSON.stringify(css)}, ${JSON.stringify(formulas)})`)}));
        win.destroy();
        app.exit(0);
    } catch (error) {
        console.error(error);
        win.destroy();
        app.exit(1);
    }
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const executable = require("electron") as unknown as string;
        const result = await promisify(execFile)(executable, [script], {env, timeout: 15000, windowsHide: true});
        assert.match(result.stdout, /Special block previews passed/);
    } finally {
        if (path.dirname(path.resolve(temporary)) === path.resolve(tmpdir()) && path.basename(temporary).startsWith("siyuan-mindmap-preview-")) {
            rmSync(temporary, {recursive: true, force: true, maxRetries: 20, retryDelay: 100});
        }
    }
});
