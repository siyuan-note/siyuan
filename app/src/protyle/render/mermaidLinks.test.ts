import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";
import {prepareMermaidLinks} from "./mermaidLinks";

test("Mermaid leaves ordinary text, callbacks and non-block protocols unchanged", () => {
    const source = [
        "graph TD", 'A["siyuan://blocks/20261213120000-abcdefg"]', "click A call hello()",
        'click A "https://example.org"', 'click A "siyuan://plugins/sample"',
        'click A "siyuan://blocks/20261213120000-abcdefg/child"', 'click A "siyuan://blocks/invalid"',
        '%% click A "siyuan://blocks/20261213120000-abcdefg"',
    ].join("\n");
    assert.equal(prepareMermaidLinks(source, "diagram").source, source);
    assert.equal(prepareMermaidLinks("mindmap\n  root", "diagram"), undefined);
    const sequence = "sequenceDiagram\nlink Alice: Link @ https://example.org/?q=siyuan://blocks/20261213120000-abcdefg";
    assert.equal(prepareMermaidLinks(sequence, "diagram").source, sequence);
});

test("Mermaid routes sanitized diagram links once in local and remote modes", {skip: !canRunBrowser, timeout: 60000}, async () => {
    const result = await runBrowserCase(async sources => {
        for (const name of ["lute", "purify", "mermaid"]) {
            const script = document.createElement("script");
            script.textContent = sources[name];
            document.head.appendChild(script);
        }
        const lute = Lute.New();
        let remoteKernel = false;
        const opened: string[] = [];
        const choices: Array<() => void> = [];
        const dependencies = {
            Constants: {PROTYLE_CDN: "", ZWSP: "\u200b"}, addScript: async () => {}, ensureBrowserCompatibility: async () => {},
            isFoldedRenderContent: () => false, isZenumlDiagram: () => false, getMermaidLayout: () => "",
            applyMermaidLayout: (value: string) => value, genIconHTML: () => '<div class="protyle-icons"></div>',
            getHostCapabilities: () => ({remoteKernel}), escapeHtml: (value: string) => value, isOnlyMeta: () => false,
            processSiYuanUri: (_app: unknown, uri: string) => opened.push(uri),
            toggleMenu: ({build}: {build: (menu: {addItem: (item: {click: () => void}) => void}) => void}) =>
                build({addItem: item => choices.push(item.click)}),
        };
        Object.assign(window, {siyuan: {config: {appearance: {mode: 0}}}});
        for (const name of ["node", "closest", "sanitize", "links", "click", "renderer"]) {
            new Function("exports", "require", sources[name])(dependencies, () => dependencies);
        }
        const api = dependencies as typeof dependencies & typeof import("./mermaidRender") & typeof import("../preview/mermaidLink");
        const root = document.createElement("div");
        document.body.appendChild(root);
        root.addEventListener("click", event => api.handleMermaidLink({} as import("../../index").App, event));
        const uri = "siyuan://blocks/20261213120000-abcdefg?avViewID=20261213120001-abcdefg&avItemID=20261213120002-abcdefg&avStandalone=1&avGroupID=20261213120003-abcdefg";
        const second = "web+siyuan://blocks/20261213120004-abcdefg?focus=1&fullscreen=1";
        const fire = (target: Element, detail = 1) => target.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true, detail}));
        for (remoteKernel of [false, true]) {
            root.className = remoteKernel ? "protyle-preview" : "protyle-wysiwyg";
            for (const source of [
                'flowchart TD\nA[电源设计] --> B\nclick A "' + uri + '"\nclick B "https://example.org"',
                'classDiagram\nclass A\nlink A "' + uri + '" "Open"',
                'stateDiagram-v2\nA --> B\nclick A href "' + uri + '"',
                'gantt\ndateFormat YYYY-MM-DD\nTask :a1, 2026-12-13, 3d\nclick a1 href "' + uri + '"',
                "sequenceDiagram\nAlice->>Bob: Hello\nlink Alice: Info @ " + uri + "\nlink Alice: Note @ " + second,
                'sequenceDiagram\nparticipant Alice as A\nAlice->>Bob: Hello\nlinks Alice: {"Info": "' + uri + '"}',
            ]) {
                root.innerHTML = lute.Md2BlockDOM("```mermaid\n" + source + "\n```");
                const block = root.firstElementChild;
                const original = block.getAttribute("data-content");
                api.mermaidRender(block);
                for (let count = 0; count < 150 && !root.querySelector("svg, .ft__error"); count++) {
                    await new Promise(resolve => setTimeout(resolve, 20));
                }
                const targets = root.querySelectorAll("[data-mermaid-link]");
                if (targets.length < (source.startsWith("gantt") ? 2 : 1) || original !== block.getAttribute("data-content")) {
                    throw Error(source + " " + root.textContent.slice(-240) + " " + targets.length);
                }
                if (source.startsWith("flowchart") && !root.querySelector('a[*|href^="https://example.org"]')) {
                    throw Error("External URL removed");
                }
                for (const target of targets) {
                    const child = target.querySelector("span, text, rect") || target;
                    if (fire(child) || fire(child, 2)) {
                        throw Error("Link did not consume click");
                    }
                    if (source.includes("Note @")) {
                        if (choices.length !== 2) throw Error("Missing actor menu");
                        choices.splice(0).forEach(click => click());
                        if (opened.pop() !== second) throw Error("Lost second URI");
                    }
                    if (opened.pop() !== uri || opened.length) throw Error("Unexpected navigation " + source);
                    if (source.startsWith("flowchart")) {
                        target.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
                        if (opened.pop() !== uri || opened.length) throw Error("Keyboard navigation failed");
                    }
                }
                const fake = targets[0].cloneNode(true) as Element;
                root.appendChild(fake);
                if (!fire(fake) || opened.length) throw Error("Untrusted link");
            }
        }
        return "passed";
    }, {
        ...browserSources({node: "src/util/nodeID.ts", closest: "src/protyle/util/hasClosest.ts",
            sanitize: "src/protyle/render/mermaidSanitize.ts", links: "src/protyle/render/mermaidLinks.ts",
            click: "src/protyle/preview/mermaidLink.ts", renderer: "src/protyle/render/mermaidRender.ts"}),
        lute: readFileSync("stage/protyle/js/lute/lute.min.js", "utf8"),
        purify: readFileSync("stage/protyle/js/protyle-html.js", "utf8"),
        mermaid: readFileSync("stage/protyle/js/mermaid/mermaid.min.js", "utf8"),
    }, "", {show: false});
    assert.match(result, /passed/);
});
