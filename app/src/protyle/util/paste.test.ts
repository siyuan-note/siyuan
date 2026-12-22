import {describe, it} from "node:test";
import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {runInNewContext} from "node:vm";
import * as ts from "../../testSupport/typescript.mjs";
import {getAVRichTextSafeURL} from "../render/av/richTextValue";
import {normalizePictureImages} from "./pictureImages";
import {htmlMathPaste, markdownMathPaste} from "./mathPaste";
import {escapeMarkdownPlainText} from "../../util/escape";
import * as androidClipboardImage from "./androidClipboardImage";
import type {HTMLClipboardRequestInput} from "../../types/api";

// 执行粘贴入口，替换剪贴板和上传接口，检查图片不会在受限片段中被丢弃。
const source = ts.transpileModule(readFileSync(join(process.cwd(), "src/protyle/util/paste.ts"), "utf8"), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText;

const createHarness = (disabled = false, richPaste = false, lute?: Lute, externalPaste?: {
    transform: (blockDOM: string, text: string, internal: boolean) => string;
    convert: (request: HTMLClipboardRequestInput) => Promise<{code: number; data: string}>;
}, android?: {read: (request: string, reply: (response: string) => void) => void}) => {
    const uploads: Array<{files: unknown; options: {document: {rootID: string}; insertPosition: unknown}}> = [];
    const position = {range: {startContainer: {}}};
    let available = true;
    let localFiles: unknown[] = [];
    let convertedHTML = "";
    let convertedBy = "";
    let checkedBlockDOM = "";
    let clipboardText = "";
    let menuClipboard: IClipboardData = {};
    let executePaste = 0;
    let selectionOffset = 0;
    const selectionNode = {};
    const editorFocus = {};
    let activeElement = editorFocus;
    const bridge = android && {
        onmessage: undefined as (event: {data: string}) => void,
        postMessage: (request: string) => android.read(request, data => bridge.onmessage({data})),
    };
    const restrictedFallback = new Error("restricted fallback");
    const mocks: Record<string, unknown> = {
        "./pictureImages": {normalizePictureImages},
        "./tableCellRichContext": {getTableCellRichContext: (): undefined => undefined},
        "../../constants": {Constants: {SIYUAN_ASSETS_IMAGE: [".png", ".jpg"], ZWSP: "\u200b"}},
        "../runtimeCapabilities": {
            getProtyleBlockDOMSanitizer: () => (html: string) => html,
            getProtylePasteTransform: () => externalPaste?.transform,
            isProtyleRichHTMLPasteEnabled: () => richPaste,
            isProtyleUploadDisabled: () => disabled,
            areProtylePluginExtensionsEnabled: () => false,
            getProtyleUnsupportedPasteBlocks: () => (blockDOM: string) => {
                checkedBlockDOM = blockDOM;
                throw restrictedFallback;
            },
        },
        "../upload/insertPosition": {
            createUploadInsertPosition: () => position,
            captureUploadDocument: () => ({rootID: "document", notebookID: "notebook"}),
            isUploadDocumentAvailable: () => available,
            isUploadInsertPositionAvailable: () => available,
        },
        "./selection": {getEditorRange: () => position.range},
        "./hasClosest": {hasClosestBlock: (): undefined => undefined},
        "./wpsPresentation": {extractWPSPresentationClipboard: (): undefined => undefined},
        "./markdownClipboard": {shouldPasteMarkdownFromHTML: () => false},
        "./mathPaste": {htmlMathPaste, markdownMathPaste},
        "../../util/escape": {escapeMarkdownPlainText},
        "../../util/fetchTimeout": {withFetchTimeout: (request: () => unknown) => request()},
        "../../util/fetch": {fetchSyncPost: (url: string, request: HTMLClipboardRequestInput) => {
            assert.equal(url, "/api/lute/html2BlockDOM");
            return externalPaste.convert(request);
        }},
        "../upload/htmlLocalAssets": {getHTMLAssetSourceURL: (): undefined => undefined, resolveHTMLAssetURLs: () => {}},
        "./androidClipboardImage": androidClipboardImage,
        "./compatibility": {getLocalFiles: async () => localFiles, readText: async () => clipboardText,
            readClipboard: async () => menuClipboard, isInAndroid: () => !!android, isInHarmony: () => false,
            getTextSiyuanFromTextHTML: (html: string) => ({textSiyuan: "", textHtml: html})},
        "../upload": {
            uploadFiles: (_protyle: unknown, files: unknown, _element: unknown, _success: unknown,
                          _complete: unknown, options: typeof uploads[number]["options"]) => uploads.push({files, options}),
            uploadLocalFiles: (files: unknown, _protyle: unknown, _upload: boolean,
                               options: typeof uploads[number]["options"]) => uploads.push({files, options}),
        },
    };
    const module = {exports: {}};
    runInNewContext(source, {module, exports: module.exports, require: (id: string) => mocks[id] || {},
        window: {siyuan: {config: {editor: {mathDelimiterCompatibility: true}}},
            JSAndroid: android ? {} : undefined, siyuanClipboardImageNative: bridge},
        getSelection: () => ({anchorNode: selectionNode, focusNode: selectionNode,
            anchorOffset: selectionOffset, focusOffset: selectionOffset}),
        DOMParser: class {
            parseFromString(html: string) {
                return {body: {innerHTML: html}, querySelector: (): null => null};
            }
        },
        Lute: {Sanitize: (html: string) => html},
        document: {get activeElement() { return activeElement; },
            createElement: () => ({content: {querySelector: (): null => null}}),
            queryCommandSupported: () => true, execCommand: () => { executePaste++; }},
    });
    const api = module.exports as {-readonly [K in keyof typeof import("./paste")]: typeof import("./paste")[K]};
    const protyle = {
        wysiwyg: {element: {contains: (node: unknown) => node === editorFocus}},
        lute: lute || {SetLatexMath: () => {}, Md2BlockDOM: (html: string) => {
            convertedHTML = html;
            convertedBy = "markdown";
            return `<div data-type="NodeParagraph">${html}</div>`;
        }, HTML2BlockDOM: (html: string) => {
            convertedHTML = html;
            convertedBy = "html";
            return `<div data-type="NodeParagraph">${html}</div>`;
        }},
    } as unknown as IProtyle;
    const paste = (files: unknown[] = [], siyuanHTML = "", textPlain = "", textHTML = "",
                   types: string[] = [], isTrusted = false, uri = "") => api.paste(protyle, {
        target: {}, isTrusted, stopPropagation() {}, preventDefault() {},
        clipboardData: {files, types, getData: (type: string) => type === "text/siyuan" ? siyuanHTML :
                type === "text/plain" ? textPlain : type === "text/html" ? textHTML : type === "image-uri" ? uri : ""},
    } as unknown as ClipboardEvent & {target: HTMLElement});
    const pasteEscaped = async (text: string) => {
        clipboardText = text;
        const originalPaste = api.paste;
        let pending: ReturnType<typeof api.paste> | undefined;
        api.paste = (...args) => {
            pending = originalPaste(...args);
            void pending.catch(() => {});
            return pending;
        };
        try {
            await api.pasteEscaped(protyle, {} as HTMLElement);
            assert.ok(pending, "escaped paste must reach the shared paste entry");
            await assert.rejects(pending, restrictedFallback);
        } finally {
            api.paste = originalPaste;
        }
    };
    return {paste, pasteEscaped, uploads, position, restrictedFallback, api,
        pasteFromMenu: (trusted: boolean) => api.pasteFromMenu(protyle, {} as HTMLElement, trusted),
        setMenuClipboard: (value: IClipboardData) => { menuClipboard = value; },
        nativePasteCommands: () => executePaste,
        moveSelection: () => { selectionOffset++; },
        moveFocus: () => { activeElement = {}; },
        getConvertedHTML: () => convertedHTML, getConvertedBy: () => convertedBy,
        getCheckedBlockDOM: () => checkedBlockDOM,
        setLocalFiles: (files: unknown[]) => { localFiles = files; },
        invalidate: () => { available = false; }};
};

describe("Android clipboard images", () => {
    const placeholder = new File([], "image-uri", {type: "image/png"});
    const types = ["text/plain", "image-uri", "Files"];
    const uri = "content://example.android/image/1";
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/0cgAAAAASUVORK5CYII=";
    const nativeImage = (request: string) => JSON.stringify({id: JSON.parse(request).id, mimeType: "image/png", data: png});

    it("uploads a recovered native image through the existing editor pipeline", async () => {
        const harness = createHarness(false, false, undefined, undefined,
            {read: (request, reply) => reply(nativeImage(request))});
        await harness.paste([placeholder], "", uri, "", types, true, uri);
        const files = harness.uploads[0].files as File[];
        assert.equal(files[0].name, "image.png");
        assert.deepEqual(Buffer.from(await files[0].arrayBuffer()), Buffer.from(png, "base64"));
        assert.equal(harness.uploads[0].options.insertPosition, harness.position);
    });

    it("does not upload placeholders or paste URI metadata if native recovery fails or the selection moves", async () => {
        const failed = createHarness(false, false, undefined, undefined,
            {read: (request, reply) => reply(JSON.stringify({id: JSON.parse(request).id}))});
        await failed.paste([placeholder], "", uri, "", types, true, uri);
        assert.equal(failed.uploads.length, 0);
        assert.equal(failed.getConvertedHTML(), "");
        const moved = createHarness(false, false, undefined, undefined, {read: (request, reply) => {
            moved.moveSelection();
            reply(nativeImage(request));
        }});
        await moved.paste([placeholder], "", "", "", types, true);
        assert.equal(moved.uploads.length, 0);
        const blurred = createHarness(false, false, undefined, undefined, {read: (request, reply) => {
            blurred.moveFocus();
            reply(nativeImage(request));
        }});
        await blurred.paste([placeholder], "", "", "", types, true);
        assert.equal(blurred.uploads.length, 0);
        blurred.setMenuClipboard({textPlain: "", textHTML: "", siyuanHTML: ""});
        await blurred.pasteFromMenu(true);
        assert.equal(blurred.uploads.length, 0);
    });

    it("leaves valid event files, mixed text and synthetic paste out of native recovery", async () => {
        let reads = 0;
        const harness = createHarness(false, false, undefined, undefined, {read: () => { reads++; }});
        const real = new File([Buffer.from(png, "base64")], "copy.png", {type: "image/png"});
        await harness.paste([real], "", "", "", types, true);
        assert.deepEqual(Array.from(harness.uploads[0].files as File[]), [real]);
        await assert.rejects(harness.paste([placeholder], "", "real text", "", types, true), harness.restrictedFallback);
        assert.equal(harness.getConvertedHTML(), "real text");
        await harness.paste([placeholder], "", "", "", types, false);
        assert.equal(reads, 0);
        assert.equal(harness.uploads.length, 1);
    });

    it("uses the Android bridge for a trusted menu paste even if execCommand is supported", async () => {
        let reads = 0;
        const harness = createHarness(false, false, undefined, undefined,
            {read: (request, reply) => { reads++; reply(nativeImage(request)); }});
        harness.setMenuClipboard({textPlain: "", textHTML: "", siyuanHTML: ""});
        await harness.pasteFromMenu(true);
        assert.equal(harness.nativePasteCommands(), 0);
        assert.equal(reads, 1);
        assert.equal((harness.uploads[0].files as File[])[0].name, "image.png");
        await harness.pasteFromMenu(false);
        assert.equal(reads, 1);
        assert.equal(harness.nativePasteCommands(), 1);
    });
});

describe("block paste into a restricted title", () => {
    const html = "<h2>First</h2><p style=\"color: red\">Second</p>";
    const text = "First\nSecond";
    const converted = '<div data-type="NodeHeading">First</div><div data-type="NodeParagraph">Second</div>';
    const flattened = '<div data-type="NodeParagraph">First Second</div>';

    it("passes HTML through body conversion and validates the flattened result", async () => {
        const harness = createHarness(false, true, undefined, {
            convert: async request => {
                assert.equal(request.dom, html);
                assert.equal(request.text, text);
                assert.equal(request.preserveSourceFormat, false);
                assert.ok(request.skipLocalAssets && request.skipBase64Assets && request.skipInlineSVGAssets);
                return {code: 0, data: converted};
            },
            transform: (blockDOM, plain, internal) => {
                assert.equal(blockDOM, converted);
                assert.equal(plain, text);
                assert.equal(internal, false);
                return flattened;
            },
        });
        await assert.rejects(harness.paste([{name: "preview.png"}], "", text, html), harness.restrictedFallback);
        assert.equal(harness.getCheckedBlockDOM(), flattened);
        assert.equal(harness.uploads.length, 0);
    });

    it("normalizes plain Markdown through the title transform before validating or inserting", async () => {
        const plain = "**First**\r\nSecond\n\nThird";
        let transformed = 0;
        const harness = createHarness(false, true, undefined, {
            convert: async () => { throw new Error("plain text does not use external HTML conversion"); },
            transform: (blockDOM, text, internal) => {
                assert.equal(blockDOM, `<div data-type="NodeParagraph">${plain}</div>`);
                assert.equal(text, plain);
                assert.equal(internal, false);
                transformed++;
                return flattened;
            },
        });
        await assert.rejects(harness.paste([], "", plain), harness.restrictedFallback);
        assert.equal(harness.getCheckedBlockDOM(), flattened);
        assert.equal(harness.getConvertedBy(), "markdown");
        assert.equal(transformed, 1);
        harness.invalidate();
        await harness.paste([], "", plain);
        assert.equal(transformed, 1, "invalidated paste cannot change the title");
    });

    it("flattens native blocks and legacy block clipboard data without external style conversion", async () => {
        let convertedExternally = false;
        const harness = createHarness(false, true, undefined, {
            convert: async () => {
                convertedExternally = true;
                return {code: 0, data: ""};
            },
            transform: (blockDOM, _plain, internal) => {
                assert.equal(blockDOM, converted);
                assert.equal(internal, true);
                return flattened;
            },
        });
        await assert.rejects(harness.paste([], converted, text, html), harness.restrictedFallback);
        assert.equal(harness.getCheckedBlockDOM(), flattened);
        await assert.rejects(harness.paste([], "", converted + "\u200b"), harness.restrictedFallback);
        assert.equal(harness.getCheckedBlockDOM(), flattened);
        assert.equal(convertedExternally, false);
    });

    it("uses clipboard text if conversion fails and cancels if the original target disappears", async () => {
        let transformed = 0;
        const harness = createHarness(false, true, undefined, {
            convert: async () => ({code: -1, data: ""}),
            transform: (blockDOM, plain) => {
                assert.equal(blockDOM, "");
                assert.equal(plain, text);
                transformed++;
                return flattened;
            },
        });
        await assert.rejects(harness.paste([], "", text, html), harness.restrictedFallback);
        assert.equal(transformed, 1);
        const pending = harness.paste([], "", text, html);
        harness.invalidate();
        await pending;
        assert.equal(transformed, 1);
    });
});

describe("escaped text paste", () => {
    if (typeof Lute === "undefined") {
        require("../../../stage/protyle/js/lute/lute.min.js");
    }
    for (const richPaste of [false, true]) {
        it(`preserves literal links and math delimiters with math compatibility enabled (richPaste=${richPaste})`, async () => {
            const lute = Lute.New();
            const harness = createHarness(false, richPaste, lute);
            const text = "**literal** [link](https://example.com) \\(x\\) \\[y\\]";
            await harness.pasteEscaped(text);
            const dom = harness.getCheckedBlockDOM();
            assert.doesNotMatch(dom, /data-type="(?:inline-math|NodeMathBlock|strong|a)"/);
            assert.equal(lute.BlockDOM2Content(dom).trim(), text);
            assert.match(markdownMathPaste(lute, "\\(x\\)", true), /data-type="inline-math"/);
        });
    }
});

describe("restricted cell image paste", () => {
    it("uploads screenshot clipboard files with the captured document and cursor", async () => {
        const harness = createHarness();
        const files = [{name: "image.png", type: "image/png"}];
        await harness.paste(files);
        assert.equal(harness.uploads.length, 1);
        assert.equal(harness.uploads[0].files, files);
        assert.equal(harness.uploads[0].options.document.rootID, "document");
        assert.equal(harness.uploads[0].options.insertPosition, harness.position);
    });

    it("uploads image files copied from the desktop clipboard", async () => {
        const harness = createHarness();
        const files = [{path: "C:/images/photo.JPG", size: 10}];
        harness.setLocalFiles(files);
        await harness.paste();
        assert.equal(harness.uploads.length, 1);
        assert.equal(harness.uploads[0].files, files);
    });

    it("does not upload after the paste target disappears", async () => {
        const harness = createHarness();
        harness.setLocalFiles([{path: "C:/image.png"}]);
        harness.invalidate();
        await harness.paste();
        assert.equal(harness.uploads.length, 0);
    });

    for (const [name, disabled, files, siyuanHTML] of [
        ["disabled uploads", true, [{name: "image.png"}], ""],
        ["unsupported files", false, [{name: "movie.mp4"}], ""],
        ["internal block content", false, [{name: "image.png"}], "internal"],
    ] as const) {
        it(`preserves restricted handling for ${name}`, async () => {
            const harness = createHarness(disabled);
            await assert.rejects(harness.paste([...files], siyuanHTML), harness.restrictedFallback);
            assert.equal(harness.uploads.length, 0);
        });
    }

    it("converts pasted HTML source before validating table cell content", async () => {
        const harness = createHarness(false, true);
        const html = '<span data-type="custom_example" style="--custom-example: #abc;">text</span>';
        await assert.rejects(harness.paste([], "", html), harness.restrictedFallback);
        assert.equal(harness.getConvertedHTML(), html);
        assert.equal(harness.getConvertedBy(), "markdown");
        assert.equal(harness.getCheckedBlockDOM(), `<div data-type="NodeParagraph">${html}</div>`);
    });

    it("retains custom spans in HTML clipboard content without changing ordinary HTML conversion", async () => {
        const custom = '<span data-type="custom_example" style="--custom-example: #abc;">text</span>';
        const customHarness = createHarness(false, true);
        await assert.rejects(customHarness.paste([], "", "text", custom), customHarness.restrictedFallback);
        assert.equal(customHarness.getConvertedBy(), "markdown");
        assert.equal(customHarness.getCheckedBlockDOM(), `<div data-type="NodeParagraph">${custom}</div>`);
        const ordinaryHarness = createHarness(false, true);
        await assert.rejects(ordinaryHarness.paste([], "", "bold", "<strong>bold</strong>"),
            ordinaryHarness.restrictedFallback);
        assert.equal(ordinaryHarness.getConvertedBy(), "html");
    });
});

describe("strip pasted IAL data attributes", () => {
    const harness = createHarness();

    it("removes data-* and on* keys from pasted block IAL", () => {
        assert.equal(harness.api.stripPastedIALDataAttributes(
            'x\n{: id="20240101000000-abc123" data-subtype="x&quot; autofocus" onmouseover="alert(1)" custom-foo="bar"}'),
            'x\n{: id="20240101000000-abc123" custom-foo="bar"}');
    });

    it("keeps data-assets for legacy asset references", () => {
        assert.equal(harness.api.stripPastedIALDataAttributes(
            'x\n{: data-assets="assets/a.png"}'),
            'x\n{: data-assets="assets/a.png"}');
    });

    it("leaves ordinary markdown and non-IAL lines untouched", () => {
        const markdown = "paragraph\n\n{: not an ial line\n\n# heading\n{: id=\"20240101000000-abc123\"}";
        assert.equal(harness.api.stripPastedIALDataAttributes(markdown), markdown);
    });
});

describe("shouldPasteClipboardImage", () => {
    const harness = createHarness();
    const excelTableWithImage = "<table border=0 cellpadding=0 cellspacing=0 width=120 style='border-collapse:collapse'>" +
        "<tr height=18><td>Cell A</td><td><img src=\"file:///C:/Temp/msohtmlclip1/01/clip_image002.png\" width=48 height=18></td></tr></table>";

    it("keeps table data for database grid pastes when a bitmap preview coexists", () => {
        assert.equal(harness.api.shouldPasteClipboardImage(excelTableWithImage, true), false);
    });

    it("keeps table data for database grid pastes without embedded images", () => {
        assert.equal(harness.api.shouldPasteClipboardImage("<table><tr><td>a\tb</td></tr></table>", true), false);
    });

    it("still prefers the image outside database targets", () => {
        assert.equal(harness.api.shouldPasteClipboardImage(excelTableWithImage, false), true);
    });

    it("uploads single clipboard images even for database targets", () => {
        assert.equal(harness.api.shouldPasteClipboardImage("<img src=\"data:image/png;base64,xxx\">", true), true);
        assert.equal(harness.api.shouldPasteClipboardImage("<img src=\"data:image/png;base64,xxx\">", false), true);
    });

    it("does not treat non-image tables as clipboard images", () => {
        assert.equal(harness.api.shouldPasteClipboardImage("<table><tr><td>plain</td></tr></table>", false), false);
        assert.equal(harness.api.shouldPasteClipboardImage("<div><p>text</p></div>", false), false);
        assert.equal(harness.api.shouldPasteClipboardImage("", true), false);
    });
});

describe("restricted cell selected text paste", () => {
    if (typeof Lute === "undefined") {
        require("../../../stage/protyle/js/lute/lute.min.js");
    }
    const lute = Lute.New();
    const runPaste = async (text: string, options: {selected?: string, code?: boolean, inlineCode?: boolean,
        unsupported?: boolean, tableCell?: boolean} = {}) => {
        const selected = options.selected ?? "Selected & text";
        const marks: Array<{type: string, value: ITextOption}> = [];
        const inserted: string[] = [];
        const messages: string[] = [];
        const range = {startContainer: {parentElement: {tagName: "DIV"}}, toString: () => selected,
            selectNodeContents: () => {}};
        const block = {classList: {contains: () => false},
            getAttribute: () => options.code ? "NodeCodeBlock" : "NodeParagraph"};
        const mocks: Record<string, unknown> = {
            "../../constants": {Constants: {ZWSP: "\u200b"}},
            "./mathPaste": {htmlMathPaste, markdownMathPaste},
            "../runtimeCapabilities": {
                getProtyleBlockDOMSanitizer: () => (html: string) => html,
                getProtylePasteTransform: (): undefined => undefined,
                isProtyleRichHTMLPasteEnabled: () => false,
                getProtyleUnsupportedPasteBlocks: () => () => options.unsupported ? ["Table"] : [],
                getProtyleUnsupportedPasteMessage: (): undefined => undefined,
                getProtyleRestrictedPlainTextHTML: (text: string) => "plain:" + text,
                isProtyleUploadDisabled: () => true,
                areProtylePluginExtensionsEnabled: () => false,
            },
            "../upload/insertPosition": {
                createUploadInsertPosition: () => ({range}),
                captureUploadDocument: () => ({}),
                getAvailableUploadInsertRange: () => range,
                isUploadInsertPositionAvailable: () => true,
            },
            "./selection": {getEditorRange: () => range},
            "./pictureImages": {normalizePictureImages},
            "./tableCellRichContext": {getTableCellRichContext: () => options.tableCell ? {} : undefined},
            "./hasClosest": {hasClosestBlock: () => block},
            "./compatibility": {isInHarmony: () => false},
            "./officeMath": {extractOfficeMathHTML: () => ""},
            "../upload/htmlLocalAssets": {resolveHTMLAssetURLs: () => {}, getHTMLAssetSourceURL: () => ""},
            "./pasteSource": {extractCrossBlockPasteContext: (html: string) => ({html})},
            "../ui/hideElements": {hideElements: () => {}},
            "./inlineElementMarker": {stripSemanticMarkersFromRangeText: () => selected},
            "../toolbar/inlineRangeBoundary": {getSelectedInlineCodeElement: (): undefined => undefined},
            "../../editor/pdfAssetLink": {getPdfAnnotationReference: (): undefined => undefined},
            "../../util/functions": {isDynamicRef: (value: string) => /^\(\(\d{14}-\w{7} '.*'\)\)$/.test(value)},
            "../toolbar/util": {resolveLinkDest: (value: string) => value.startsWith("assets/") ? value : lute.GetLinkDest(value)},
            "../render/av/richTextValue": {getAVRichTextSafeURL},
            "./normalizeText": {removeZWJ: (value: string) => value},
            "./queryEmbedClipboard": {neutralizePastedJSEmbedHTML: (value: string) => value},
            "./insertHTML": {insertHTML: (value: string) => inserted.push(value)},
            "../../dialog/message": {showMessage: (value: string) => messages.push(value)},
            "../../util/escape": {escapeHtml: (value: string) => value},
        };
        const module = {exports: {}};
        runInNewContext(source, {module, exports: module.exports, require: (id: string) => mocks[id] || {},
            DOMParser: class {parseFromString() {
                return {querySelector: (): null => null, querySelectorAll: (): Element[] => [], body: {innerHTML: ""}};
            }},
            Lute: {Sanitize: (value: string) => value}, URL,
            window: {siyuan: {config: {editor: {mathDelimiterCompatibility: true}},
                languages: {cellPasteUnsupported: "Unsupported: ${x}"}}},
        });
        const protyle = {
            lite: true,
            lute: {SetLatexMath: () => {}, Md2BlockDOM: (value: string) => value},
            hint: {enableExtend: false},
            wysiwyg: {element: {querySelectorAll: (): Element[] => []}},
            toolbar: {range, getCurrentType: () => options.inlineCode ? ["code"] : [],
                setInlineMark: (_protyle: unknown, type: string, _action: string, value: ITextOption) => {
                    marks.push({type, value});
                    return [{}];
                }},
        } as unknown as IProtyle;
        await (module.exports as typeof import("./paste")).paste(protyle, {
            textPlain: text, textHTML: "", siyuanHTML: "", target: block as unknown as HTMLElement,
        });
        return {marks, inserted, messages};
    };

    it("applies a static reference with the selected anchor text", async () => {
        const result = await runPaste("((20260921000000-abcdefg 'Document title'))");
        assert.equal(result.marks.length, 1);
        assert.equal(result.marks[0].type, "block-ref");
        assert.equal(result.marks[0].value.color, "20260921000000-abcdefg\u200bs\u200bSelected & text");
        assert.deepEqual(result.inserted, []);
    });

    for (const url of ["https://example.com", "https://www.baidu.com/s?wd=_version_", "assets/document.pdf"]) {
        it(`attaches ${url} without replacing the selected text`, async () => {
            const result = await runPaste(url);
            assert.equal(result.marks[0].type, "a");
            assert.equal(result.marks[0].value.color, url);
            assert.deepEqual(result.inserted, []);
        });
    }

    for (const [text, options] of [
        ["ordinary text", {}],
        ["https://example.com", {selected: ""}],
        ["https://example.com", {code: true}],
        ["https://example.com", {inlineCode: true}],
        ["file:///private/document", {}],
        ["D:\\基线测试\\文档.docx", {tableCell: true}],
    ] as const) {
        it(`retains plain text fallback for ${text} ${JSON.stringify(options)}`, async () => {
            const result = await runPaste(text, options);
            assert.deepEqual(result.marks, []);
            assert.deepEqual(result.inserted, ["plain:" + text]);
        });
    }

    for (const url of ["file:///D:\\基线测试\\文档.docx", "file:///tmp/document"]) {
        it(`attaches ${url} to selected table cell text`, async () => {
            const result = await runPaste(url, {tableCell: true});
            assert.equal(result.marks[0].type, "a");
            assert.equal(result.marks[0].value.color, url);
            assert.deepEqual(result.inserted, []);
        });
    }

    it("rejects unsupported content before changing the selection", async () => {
        const result = await runPaste("https://example.com", {unsupported: true});
        assert.deepEqual(result.marks, []);
        assert.deepEqual(result.inserted, []);
        assert.equal(result.messages.length, 1);
    });
});
