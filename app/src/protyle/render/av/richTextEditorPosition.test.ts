import * as assert from "node:assert/strict";
import {after, before, describe, it} from "node:test";
import {positionAVRichTextEditor} from "./richTextEditorPosition";

interface RectOptions {
    left: number;
    top: number;
    width: number;
    height: number;
}

const createRect = (options: RectOptions): DOMRect => ({
    x: options.left,
    y: options.top,
    left: options.left,
    top: options.top,
    width: options.width,
    height: options.height,
    right: options.left + options.width,
    bottom: options.top + options.height,
    toJSON: () => ({}),
});

const createPanel = (height: number) => {
    const style: Record<string, string> = {};
    const panel = {
        dataset: {} as DOMStringMap,
        style,
        height,
        getBoundingClientRect() {
            return createRect({
                left: parseFloat(style.left) || 0,
                top: parseFloat(style.top) || 0,
                width: Math.max(parseFloat(style.minWidth), Math.min(parseFloat(style.width), parseFloat(style.maxWidth))),
                height: Math.max(parseFloat(style.minHeight), Math.min(parseFloat(style.height) || this.height, parseFloat(style.maxHeight))),
            });
        },
    };
    return panel;
};

const createAnchor = (options: RectOptions) => ({
    getBoundingClientRect: () => createRect(options),
}) as HTMLElement;

describe("attribute view rich-text editor positioning", () => {
    const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");

    before(() => {
        Object.defineProperty(globalThis, "window", {
            configurable: true,
            value: {innerWidth: 1066, innerHeight: 540},
        });
        Object.defineProperty(globalThis, "document", {
            configurable: true,
            value: {getElementById: (): null => null, querySelector: (): null => null},
        });
    });

    after(() => {
        if (windowDescriptor) {
            Object.defineProperty(globalThis, "window", windowDescriptor);
        } else {
            delete (globalThis as {window?: Window}).window;
        }
        if (documentDescriptor) {
            Object.defineProperty(globalThis, "document", documentDescriptor);
        } else {
            delete (globalThis as {document?: Document}).document;
        }
    });

    it("moves up just enough to fit while still covering a low cell", () => {
        const panel = createPanel(240);
        const anchor = createAnchor({left: 551, top: 412, width: 199, height: 32});

        positionAVRichTextEditor(panel as unknown as HTMLElement, anchor);

        assert.equal(panel.style.left, "551px");
        assert.equal(panel.style.top, "292px");
        assert.equal(panel.style.width, "240px");
        assert.equal(panel.style.maxHeight, "480px");
        assert.equal(panel.getBoundingClientRect().bottom, 532);
    });

    it("aligns with the top of the cell when it fits", () => {
        Object.assign(window, {innerWidth: 1000, innerHeight: 800});
        const panel = createPanel(36);
        const anchor = createAnchor({left: 100, top: 100, width: 150, height: 32});

        positionAVRichTextEditor(panel as unknown as HTMLElement, anchor);

        assert.equal(panel.style.top, "100px");
        assert.equal(panel.getBoundingClientRect().top, anchor.getBoundingClientRect().top);
    });

    it("keeps horizontal margins and follows changes to the measured panel height", () => {
        Object.assign(window, {innerWidth: 600, innerHeight: 540});
        const panel = createPanel(36);
        const anchor = createAnchor({left: 551, top: 412, width: 199, height: 32});

        positionAVRichTextEditor(panel as unknown as HTMLElement, anchor);
        assert.equal(panel.style.left, "352px");
        assert.equal(panel.style.top, "412px");

        panel.height = 300;
        positionAVRichTextEditor(panel as unknown as HTMLElement, anchor);
        assert.equal(panel.style.top, "232px");
        assert.equal(panel.getBoundingClientRect().bottom, 532);
    });

    it("matches a wide cell and caps the width in a narrow viewport", () => {
        const panel = createPanel(36);
        const anchor = createAnchor({left: 32, top: 120, width: 340, height: 32});
        Object.assign(window, {innerWidth: 600, innerHeight: 540});
        positionAVRichTextEditor(panel as unknown as HTMLElement, anchor);
        assert.equal(panel.style.width, "340px");

        Object.assign(window, {innerWidth: 220});
        positionAVRichTextEditor(panel as unknown as HTMLElement, anchor);
        assert.equal(panel.getBoundingClientRect().width, 204);
        assert.equal(panel.style.left, "8px");
    });

    it("keeps the dragged size through reflow and temporary viewport constraints", () => {
        Object.assign(window, {innerWidth: 900, innerHeight: 540});
        const panel = createPanel(200);
        const anchor = createAnchor({left: 500, top: 400, width: 180, height: 32});
        const position = () => positionAVRichTextEditor(panel as unknown as HTMLElement, anchor);
        position();

        panel.style.width = "520px";
        panel.height = 100;
        position();
        assert.equal(panel.getBoundingClientRect().width, 520);
        assert.equal(panel.style.left, "372px");
        assert.equal(panel.style.top, "400px");

        panel.style.height = "510px";
        position();
        assert.equal(panel.getBoundingClientRect().height, 510);
        assert.equal(panel.style.top, "22px");

        Object.assign(window, {innerWidth: 420, innerHeight: 320});
        position();
        assert.equal(panel.getBoundingClientRect().width, 404);
        assert.equal(panel.getBoundingClientRect().height, 304);
        assert.equal(panel.style.left, "8px");
        assert.equal(panel.style.top, "8px");

        Object.assign(window, {innerWidth: 1100, innerHeight: 800});
        position();
        assert.equal(panel.getBoundingClientRect().width, 520);
        assert.equal(panel.getBoundingClientRect().height, 510);
        assert.equal(panel.style.left, "500px");
        assert.equal(panel.style.top, "282px");
    });
});
