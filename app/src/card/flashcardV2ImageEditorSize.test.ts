import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {extendFlashcardV2ImageRegion, flashcardImageOCRRegions, flashcardV2ImageRegionContains} from "./flashcardV2ImageRegion";

class Control {
    value = "";
    checked = false;
    textContent = "";
    dataset: Record<string, string> = {};
    toggleAttribute(name: string, value: boolean) {
        if (value) {
            this.attributes.set(name, "");
        } else {
            this.attributes.delete(name);
        }
    }
    focus() {}
    attributes = new Map<string, string>();
    getAttribute(key: string) { return this.attributes.get(key); }
    setAttribute(key: string, value: string) { this.attributes.set(key, value); }
    innerHTML = "";
    disabled = false;
    private classes = new Set<string>();
    classList = {contains: (name: string) => this.classes.has(name), toggle: (name: string, enable: boolean) => {
        if (enable) {
            this.classes.add(name);
        } else {
            this.classes.delete(name);
        }
    }};
    listeners = new Map<string, (event?: unknown) => void>();
    addEventListener(type: string, listener: (event?: unknown) => void) { this.listeners.set(type, listener); }
    removeEventListener(type: string) { this.listeners.delete(type); }
    emit(type: string, event?: unknown) { this.listeners.get(type)?.(event); }
}

test("image reveal order keeps its position and arrow controls together at narrow widths", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const css = readFileSync("src/assets/scss/business/_card.scss", "utf8");
    assert.match(source, /fn__flex fn__flex-center card__v2-image-step-actions">\s*<span data-type="imageStepNumber"><\/span>\s*<button[^>]+data-type="imageStepUp"[\s\S]*?<button[^>]+data-type="imageStepDown"/);
    assert.match(css, /\.card__v2-image-step-actions \{\s*flex: 0 0 auto;/);
    assert.match(css, /\.card__v2-image-step-order \{[\s\S]*?word-break: normal;/);
});

const setup = (initialShapeType = "rectangle", origin = {x: .1, y: .2} as {x?: number, y?: number},
    front = {newSource: false, showOther: false, saved: undefined as string | undefined}) => {
    const draws: number[][] = [];
    const messages: string[] = [];
    const fills: string[] = [];
    const context = {beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, ellipse() {},
        fillStyle: "", rect: (...values: number[]) => draws.push(values), fill() { fills.push(this.fillStyle); }, stroke() {}, arc() {},
        setTransform() {}, clearRect() {}, strokeRect() {}, fillRect() {}, save() {}, restore() {}, setLineDash() {},
        strokeText() {}, fillText() {}};
    const image = Object.assign(new Control(), {clientWidth: 600, clientHeight: 300, naturalWidth: 600, naturalHeight: 300, style: {width: ""},
        parentElement: {offsetLeft: 0, offsetTop: 0},
        getBoundingClientRect: () => ({width: 480, height: 240})});
    const canvas = Object.assign(new Control(), {width: 0, height: 0, style: {width: "", height: ""},
        getContext: () => context, setPointerCapture() {},
        getBoundingClientRect: () => ({left: 20, top: 30,
            width: parseFloat(canvas.style.width) * .8, height: parseFloat(canvas.style.height) * .8})});
    const viewport = Object.assign(new Control(), {clientWidth: 600, clientHeight: 300, scrollLeft: 0, scrollTop: 0,
        scrollTo: (point: {left: number, top: number}) => {
            viewport.scrollLeft = point.left;
            viewport.scrollTop = point.top;
        }});
    const textInput = () => Object.assign(new Control(), {matches: (selector: string) => selector.startsWith("input:not")});
    const labelInput = textInput();
    const answerInput = Object.assign(textInput(), {maxLength: 2048});
    const explanationSearch = new Control();
    const explanationUnlink = new Control();
    const explanationSummary = new Control();
    const tools = ["edit", "rectangle", "ellipse", "polygon", "pan"].map(imageTool => Object.assign(new Control(), {dataset: {imageTool}}));
    const groupLocations = new Control();
    const selectionTools = Object.assign(new Control(), {offsetWidth: 150, offsetHeight: 30,
        style: {left: "", top: "", setProperty() {}}});
    const markers = new Set<Control>();
    const maskControls = Object.assign(new Control(), {append: (...nodes: Control[]) => nodes.forEach(node => markers.add(node))});
    const imageDialog = new Control();
    const controls = new Map<string, Control>([["img", image], ["canvas", canvas], [".card__v2-image-viewport", viewport]]);
    for (const key of ["imageGroup", "imageFrontMode", "finishPolygon", "undoImageShape", "deleteImageShape",
        "zoomImageIn", "zoomImageOut", "resetImageZoom", "mergeImageShapes", "splitImageShapes",
        "actualImageSize", "fullscreenImageEditor", "drawImageRegion", "resetImageRegion", "recognizeImageMasks", "recognizeImageAnswers",
        "pauseImageGroups", "resumeImageGroups", "pauseAllImageGroups", "resumeAllImageGroups"]) {
        controls.set(`[data-type="${key}"]`, Object.assign(new Control(), {querySelector: (): undefined => undefined}));
    }
    controls.set('[data-type="imageGroupLocations"]', groupLocations);
    controls.set(".card__v2-image-selection-tools", selectionTools);
    controls.set(".card__v2-image-mask-controls", maskControls);
    const fields = new Map([["input", labelInput], ['[data-type="imageMaskAnswer"]', answerInput],
        ['[data-type="searchImageExplanation"]', explanationSearch], ['[data-type="unlinkImageExplanation"]', explanationUnlink],
        ['[data-type="imageExplanationSummary"]', explanationSummary]]);
    controls.set('[data-type="imageMaskLabelField"]', Object.assign(new Control(), {
        querySelector: (selector: string) => fields.get(selector),
    }));
    const orderControls = new Map(["input", '[data-type="imageStepUp"]', '[data-type="imageStepDown"]',
        '[data-type="imageStepNumber"]'].map(key => [key, new Control()]));
    controls.set('[data-type="imageStepOrder"]', Object.assign(new Control(), {
        querySelector: (selector: string) => orderControls.get(selector),
    }));
    const window = Object.assign(new Control(), {devicePixelRatio: 2, innerHeight: 900,
        siyuan: {languages: {new: "New", flashcardImageRegionMustContainMasks: "Include every mask", flashcardSelectImageMask: "Select mask ${index}"},
            config: {flashcard: {showOtherImageMasks: front.showOther}}}});
    const document = Object.assign(new Control(), {createElement: () => {
        const node = Object.assign(new Control(), {style: {left: "", top: ""}, remove: () => { markers.delete(node); }});
        return node;
    }});
    let resize: () => void;
    let disconnected = false;
    let cancelled = false;
    let frame: () => void;
    let id = 0;
    const initial = front.newSource ? undefined : {frontMode: front.saved, groups: [{id: "group", displayOrder: 0, shapeIDs: ["existing"]}],
        shapes: [{id: "existing", type: initialShapeType, ...(initialShapeType === "polygon" ?
            {points: [{x: .1, y: .2}, {x: .4, y: .2}, {x: .4, y: .6}, {x: .1, y: .6}]} :
            {...origin, width: .3, height: .4})}]};
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const snippet = source.slice(source.indexOf("const bindFlashcardV2ImageEditor ="),
        source.indexOf("const openFlashcardV2AdvancedSourceEditor ="));
    const editor = runInNewContext(transpileModule(snippet +
        '\nbindFlashcardV2ImageEditor(element, "assets/image.png", () => {}, initial);', {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        window, document, initial, AbortController,
        element: Object.assign(new Control(), {querySelector: (selector: string) => controls.get(selector),
            querySelectorAll: () => tools, closest: (selector: string) => selector === ".card__v2-advanced-dialog" ? imageDialog : undefined,
            contains: () => true}),
        bindFlashcardV2Pinch: () => {}, escapeAttr: (value: string) => value, genUUID: () => `generated-${++id}`,
        openFlashcardBlockSearch: (_source: string, select: (id: string, summary: string) => void) =>
            select("20261128123000-abcdefg", "Explanation"),
        extendFlashcardV2ImageRegion, flashcardImageOCRRegions, flashcardV2ImageRegionContains,
        fetchPost: (url: string, request: {localOnly: boolean}, callback: (value: object) => void) => {
            assert.equal(url, "/api/asset/ocr");
            assert.equal(request.localOnly, true);
            callback({data: {ocrJSON: [{level: "5", page_num: "1", left: "300", top: "60", width: "120", height: "50", text: " Mercury "}]}});
            return Promise.resolve();
        },
        showMessage: (value: string) => messages.push(value),
        requestAnimationFrame: (callback: () => void) => { frame = callback; return 1; },
        cancelAnimationFrame: () => { cancelled = true; },
        ResizeObserver: class {
            constructor(private callback: () => void) {}
            observe(target: unknown) {
                assert.ok(target === image || target === viewport);
                if (target === image) { resize = this.callback; }
            }
            disconnect() { disconnected = true; }
        },
    });
    return {editor, image, canvas, draws, fills, window, document, viewport, labelInput, answerInput, explanationSearch, explanationUnlink,
        explanationSummary, messages, orderControls,
        groupLocations, selectionTools, imageDialog, tools, markers, maskControls,
        chooseTool: (tool: string) => tools.find(button => button.dataset.imageTool === tool).emit("click"),
        control: (key: string) => controls.get('[data-type="' + key + '"]'), frame: () => frame(), resize: () => resize(),
        disconnected: () => disconnected, cancelled: () => cancelled};
};

test("image mask answers and explanation IDs are saved independently and can be undone", () => {
    const state = setup();
    state.frame();
    state.chooseTool("edit");
    const pointer = {clientX: 20 + .25 * 480, clientY: 30 + .4 * 240, button: 0, pointerId: 1};
    state.canvas.emit("pointerdown", pointer);
    state.canvas.emit("pointerup", pointer);
    state.answerInput.value = " answer ";
    state.answerInput.emit("input");
    state.answerInput.emit("blur");
    state.explanationSearch.emit("click");
    const shape = () => state.editor.getConfig().shapes[0];
    assert.equal(shape().answer, "answer");
    assert.equal(shape().explanationBlockID, "20261128123000-abcdefg");
    assert.equal(state.explanationSummary.textContent, "Explanation");
    state.explanationUnlink.emit("click");
    assert.equal(shape().explanationBlockID, undefined);
    assert.equal(state.explanationSummary.textContent, "");
    state.control("undoImageShape").emit("click");
    assert.equal(shape().explanationBlockID, "20261128123000-abcdefg");
    state.control("undoImageShape").emit("click");
    assert.equal(shape().answer, "answer");
    assert.equal(shape().explanationBlockID, undefined);
    assert.equal(shape().id, "existing");
    state.editor.destroy();
});

test("each drawing tool selects and moves a prior mask and can still start a new overlapping mask", () => {
    for (const tool of ["rectangle", "ellipse", "polygon"]) {
        const state = setup();
        state.frame();
        state.chooseTool(tool);
        const at = (x: number, y: number, altKey = false) => ({clientX: 20 + x * 480, clientY: 30 + y * 240,
            button: 0, pointerId: 1, altKey});
        const drag = (x: number, y: number, endX: number, endY: number, altKey = false) => {
            state.canvas.emit("pointerdown", at(x, y, altKey));
            state.canvas.emit("pointerup", at(endX, endY));
        };
        drag(.25, .4, .25, .4);
        assert.equal(state.selectionTools.classList.contains("fn__none"), false);
        drag(.25, .4, .3, .45);
        assert.ok(Math.abs(state.editor.getConfig().shapes[0].x - .15) < .001);
        if (tool === "polygon") {
            drag(.25, .4, .25, .4, true);
            drag(.35, .4, .35, .4);
            drag(.35, .5, .35, .5);
            state.control("finishPolygon").emit("click");
        } else {
            drag(.25, .4, .35, .5, true);
        }
        assert.equal(state.editor.getConfig().shapes[1].type, tool);
        state.editor.destroy();
    }
});

test("a group crop must cover its masks, grows when they move, and can be reset and undone", () => {
    const state = setup();
    state.frame();
    const click = (key: string) => state.control(key).emit("click");
    const pointer = (x: number, y: number) => ({clientX: 20 + x * 480, clientY: 30 + y * 240, button: 0, pointerId: 1});
    const drag = (x: number, y: number, endX: number, endY: number) => {
        state.canvas.emit("pointerdown", pointer(x, y));
        state.canvas.emit("pointerup", pointer(endX, endY));
    };
    const region = () => state.editor.getConfig().groups[0].visibleRegion;
    drag(.25, .4, .25, .4);
    click("drawImageRegion");
    drag(.2, .25, .35, .5);
    assert.equal(region(), undefined);
    assert.deepEqual(state.messages, ["Include every mask"]);
    drag(.05, .1, .55, .8);
    assert.equal(region().x, .05);
    assert.equal(region().width, .5);
    assert.equal(state.control("drawImageRegion").getAttribute("aria-pressed"), "false");
    drag(.25, .4, .65, .4);
    assert.ok(Math.abs(region().x + region().width - .8) < 1e-9);
    click("resetImageRegion");
    assert.equal(region(), undefined);
    click("undoImageShape");
    assert.ok(Math.abs(region().x + region().width - .8) < 1e-9);
    assert.equal(state.editor.getConfig().groups[0].id, "group");
    state.editor.destroy();
});

test("dialog transform does not shrink the editor canvas twice", () => {
    const state = setup();
    state.frame();
    assert.equal(state.canvas.style.width, "600px");
    assert.equal(state.canvas.style.height, "300px");
    assert.equal(state.canvas.width, 1200);
    assert.equal(state.canvas.height, 600);
    assert.deepEqual(state.draws.at(-1), [60, 60, 180, 120]);
    state.editor.destroy();
});

test("layout resize redraws existing normalized shapes and transformed pointers stay normalized", () => {
    const state = setup();
    state.chooseTool("rectangle");
    state.image.clientWidth = 400;
    state.image.clientHeight = 200;
    state.resize();
    assert.equal(state.canvas.style.width, "400px");
    assert.deepEqual(state.draws.at(-1), [40, 40, 120, 80]);
    state.canvas.emit("pointerdown", {clientX: 100, clientY: 70, pointerId: 1, button: 0});
    state.canvas.emit("pointerup", {clientX: 260, clientY: 150, pointerId: 1});
    const shape = state.editor.getConfig().shapes[1];
    assert.equal(shape.x, .25);
    assert.equal(shape.y, .25);
    assert.equal(shape.width, .5);
    assert.equal(shape.height, .5);
    state.window.devicePixelRatio = 1;
    state.window.emit("resize");
    assert.equal(state.canvas.width, 400);
    state.image.clientWidth = 200;
    state.image.clientHeight = 100;
    state.window.devicePixelRatio = 2;
    state.resize();
    assert.equal(state.canvas.width, 400);
    assert.equal(state.canvas.style.width, "200px");
    state.editor.destroy();
});

test("destroy removes global hooks and prevents pending resize or animation callbacks drawing", () => {
    const state = setup();
    state.editor.destroy();
    state.frame();
    state.resize();
    state.editor.redraw();
    assert.equal(state.draws.length, 0);
    assert.equal(state.disconnected(), true);
    assert.equal(state.cancelled(), true);
    assert.equal(state.window.listeners.size, 0);
    assert.equal(state.document.listeners.size, 0);
    assert.equal(state.image.listeners.size, 0);
});

test("editing keeps the existing shape and group IDs and deletion is undoable", () => {
    const state = setup();
    state.frame();
    assert.equal(state.tools.find(tool => tool.dataset.imageTool === "rectangle").getAttribute("aria-pressed"), "true");
    const at = (x: number, y: number) => ({clientX: 20 + x * 480, clientY: 30 + y * 240, pointerId: 1, button: 0});
    state.canvas.emit("pointerdown", at(.25, .4));
    state.canvas.emit("pointerup", at(.25, .4));
    state.canvas.emit("pointerdown", at(.25, .4));
    state.canvas.emit("pointerup", at(.35, .5));
    const moved = state.editor.getConfig();
    assert.equal(moved.shapes[0].id, "existing");
    assert.equal(moved.groups[0].id, "group");
    assert.ok(Math.abs(moved.shapes[0].x - .2) < 1e-9);
    state.canvas.emit("pointerdown", at(.5, .7));
    state.canvas.emit("pointerup", at(.55, .8));
    assert.ok(Math.abs(state.editor.getConfig().shapes[0].width - .35) < 1e-9);
    state.control("deleteImageShape").emit("click");
    assert.equal(state.editor.getConfig().groups.length, 0);
    state.control("undoImageShape").emit("click");
    assert.equal(state.editor.getConfig().shapes[0].id, "existing");
    state.editor.destroy();
});

test("zoom and panning leave normalized shape coordinates unchanged", () => {
    const state = setup();
    state.frame();
    const original = state.editor.getConfig();
    state.control("zoomImageIn").emit("click");
    assert.equal(state.image.style.width, "900px");
    assert.equal(state.control("resetImageZoom").textContent, "150%");
    state.chooseTool("pan");
    state.canvas.emit("pointerdown", {clientX: 150, clientY: 150, pointerId: 1, button: 0});
    state.canvas.emit("pointermove", {clientX: 100, clientY: 110, pointerId: 1});
    assert.equal(state.viewport.scrollLeft, 50);
    assert.equal(state.viewport.scrollTop, 40);
    assert.deepEqual(state.editor.getConfig(), original);
    state.canvas.emit("pointercancel", {pointerId: 1});
    state.control("resetImageZoom").emit("click");
    assert.equal(state.image.style.width, "600px");
    state.editor.destroy();
});

test("merging uses the active group ID and splitting assigns new IDs to the other shapes", () => {
    const state = setup();
    state.frame();
    state.chooseTool("rectangle");
    const at = (x: number, y: number, shiftKey = false) => ({
        clientX: 20 + x * 480, clientY: 30 + y * 240, pointerId: 1, button: 0, shiftKey,
    });
    state.canvas.emit("pointerdown", at(.6, .2));
    state.canvas.emit("pointerup", at(.9, .5));
    const added = state.editor.getConfig().groups[1];
    state.canvas.emit("pointerdown", at(.2, .3, true));
    state.control("mergeImageShapes").emit("click");
    const merged = state.editor.getConfig();
    assert.equal(merged.groups.length, 1);
    assert.equal(merged.groups[0].id, "group");
    assert.equal(merged.groups[0].shapeIDs.length, 2);
    state.canvas.emit("pointerdown", at(.2, .3, true));
    state.control("splitImageShapes").emit("click");
    const split = state.editor.getConfig();
    assert.equal(split.groups[0].id, "group");
    assert.equal(split.groups[0].shapeIDs[0], "existing");
    assert.notEqual(split.groups[1].id, added.id);
    assert.equal(split.groups[1].shapeIDs[0], added.shapeIDs[0]);
    state.editor.destroy();
});

test("canvas tools support immediate adjustment, marquee selection from a mask, and group location", () => {
    const state = setup();
    state.frame();
    const key = (value: string) => {
        let handled = false;
        state.canvas.emit("keydown", {key: value, preventDefault: () => { handled = true; }, stopPropagation() {}});
        assert.equal(handled, true);
    };
    const drag = (x: number, y: number, endX: number, endY: number) => {
        const at = (px: number, py: number) => ({
            clientX: 20 + px * 480, clientY: 30 + py * 240, pointerId: 1, button: 0,
        });
        state.canvas.emit("pointerdown", at(x, y));
        state.canvas.emit("pointermove", at(endX, endY));
        state.canvas.emit("pointerup", at(endX, endY));
    };
    key("p");
    assert.equal(state.tools.find(tool => tool.dataset.imageTool === "polygon").getAttribute("aria-pressed"), "true");
    key("r");
    drag(.6, .2, .8, .5);
    assert.equal(state.editor.getConfig().shapes.length, 2);
    assert.equal(state.selectionTools.classList.contains("fn__none"), false);
    drag(.7, .35, .75, .4);
    assert.equal(state.editor.getConfig().shapes.length, 2);
    assert.ok(Math.abs(state.editor.getConfig().shapes[1].x - .65) < 1e-9);
    key("v");
    drag(.15, .25, .95, .9);
    assert.equal(state.control("mergeImageShapes").disabled, false);
    state.control("mergeImageShapes").emit("click");
    const [group] = state.editor.getConfig().groups;
    assert.equal(group.shapeIDs.length, 2);
    assert.match(state.control("imageGroup").innerHTML, /^<option value="">New<\/option><option [^>]+>1<\/option>$/);
    state.groupLocations.emit("click", {target: {closest: () => ({dataset: {imageGroupLocation: group.id}})}});
    assert.equal(state.selectionTools.classList.contains("fn__none"), false);
    assert.notEqual(state.viewport.scrollLeft, 0);
    state.editor.destroy();
});

test("group badges stay visible and mask checkboxes and platform select-all extend the selection", () => {
    const state = setup();
    state.frame();
    assert.match(state.fills[0], /, 0\.22\)$/);
    const at = (x: number, y: number) => ({clientX: 20 + x * 480, clientY: 30 + y * 240, pointerId: 1, button: 0});
    state.canvas.emit("pointerdown", at(.6, .2));
    state.canvas.emit("pointerup", at(.8, .5));
    const badges = () => [...state.markers].filter(marker => !marker.dataset.imageMask).map(marker => marker.textContent);
    const boxes = [...state.markers].filter(marker => marker.dataset.imageMask);
    assert.deepEqual(badges(), ["1", "2"]);
    assert.deepEqual(boxes.map(box => box.classList.contains("fn__none")), [false, true]);
    state.maskControls.emit("change", {target: boxes[0]});
    assert.ok(boxes.every(box => box.checked && !box.classList.contains("fn__none")));
    state.maskControls.emit("change", {target: boxes[1]});
    assert.deepEqual(boxes.map(box => box.checked), [true, false]);
    for (const modifier of ["ctrlKey", "metaKey"]) {
        let prevented = false;
        const shortcut = {key: "a", [modifier]: true, preventDefault: () => { prevented = true; }, stopPropagation() {}};
        state.document.emit("keydown", {...shortcut, target: state.answerInput});
        assert.equal(prevented, false);
        state.document.emit("keydown", {...shortcut, target: state.canvas});
        assert.equal(prevented, true);
        assert.ok(boxes.every(box => box.checked));
    }
    state.control("mergeImageShapes").emit("click");
    assert.deepEqual(badges(), ["1", "1"]);
    state.editor.destroy();
});

test("local OCR fills answers only when requested and does not add duplicate boxes", async () => {
    for (const fillAnswers of [false, true]) {
        const state = setup();
        state.frame();
        state.control("recognizeImageAnswers").checked = fillAnswers;
        state.control("recognizeImageMasks").emit("click");
        await new Promise(resolve => setImmediate(resolve));
        const shapes = state.editor.getConfig().shapes;
        assert.equal(shapes.length, 2);
        assert.equal(shapes[1].answer, fillAnswers ? "Mercury" : undefined);
        assert.equal("text" in shapes[1], false);
        state.control("recognizeImageMasks").emit("click");
        assert.equal(state.editor.getConfig().shapes.length, 2);
        state.editor.destroy();
    }
});

test("clicking blank canvas clears selection and Escape consumes only the nearest editing layer", () => {
    for (const tool of ["rectangle", "ellipse"]) {
        const state = setup();
        state.frame();
        const control = state.control;
        const click = (x: number, y: number) => {
            const at = {clientX: 20 + x * 480, clientY: 30 + y * 240, pointerId: 1, button: 0};
            state.canvas.emit("pointerdown", at);
            state.canvas.emit("pointerup", at);
        };
        const escape = () => {
            let consumed = false;
            state.document.emit("keydown", {key: "Escape", target: state.canvas,
                preventDefault: () => { consumed = true; }, stopPropagation() {}});
            return consumed;
        };
        state.chooseTool(tool);
        click(.25, .4);
        assert.equal(state.selectionTools.classList.contains("fn__none"), false);
        click(.8, .8);
        assert.equal(state.selectionTools.classList.contains("fn__none"), true);
        assert.equal(state.editor.hasChanges(), false);
        state.chooseTool("polygon");
        control("fullscreenImageEditor").emit("click");
        click(.7, .2);
        click(.8, .3);
        click(.7, .4);
        assert.equal(control("finishPolygon").disabled, false);
        assert.equal(escape(), true);
        assert.equal(control("finishPolygon").disabled, true);
        assert.equal(control("fullscreenImageEditor").getAttribute("aria-pressed"), "true");
        click(.25, .4);
        control("drawImageRegion").emit("click");
        assert.equal(control("drawImageRegion").classList.contains("b3-button--primary"), true);
        assert.equal(escape(), true);
        assert.equal(control("drawImageRegion").getAttribute("aria-pressed"), "false");
        assert.equal(control("drawImageRegion").classList.contains("b3-button--outline"), true);
        assert.equal(state.selectionTools.classList.contains("fn__none"), false);
        assert.equal(escape(), true);
        assert.equal(state.selectionTools.classList.contains("fn__none"), true);
        assert.equal(escape(), true);
        assert.equal(control("fullscreenImageEditor").getAttribute("aria-pressed"), "false");
        assert.equal(escape(), false);
        state.editor.destroy();
    }
});

test("group suspension controls stage existing and new group states and can undo them", () => {
    const state = setup();
    state.frame();
    state.editor.loadSuspensions(new Map([["group", {suspended: true}]]));
    assert.match(state.groupLocations.innerHTML, /card__v2-image-group-paused/);
    assert.equal(state.control("pauseAllImageGroups").disabled, true);
    state.control("resumeAllImageGroups").emit("click");
    assert.deepEqual(Array.from(state.editor.groupSuspensions(), ([id, paused]) => [id, paused]), [["group", false]]);
    assert.doesNotMatch(state.groupLocations.innerHTML, /card__v2-image-group-paused/);
    state.control("undoImageShape").emit("click");
    assert.equal(state.editor.groupSuspensions().size, 0);
    assert.match(state.groupLocations.innerHTML, /card__v2-image-group-paused/);
    const down = {clientX: 20 + .65 * 480, clientY: 30 + .45 * 240, pointerId: 1, button: 0};
    state.canvas.emit("pointerdown", down);
    state.canvas.emit("pointerup", {...down, clientX: down.clientX + 45, clientY: down.clientY + 45});
    const added = state.editor.getConfig().groups[1];
    state.control("pauseImageGroups").emit("click");
    assert.deepEqual(Array.from(state.editor.groupSuspensions(), ([id, paused]) => [id, paused]), [[added.id, true]]);
    assert.equal(state.control("pauseAllImageGroups").disabled, true);
    state.editor.destroy();
});

test("new image sources use the remembered masking preference and existing sources use their own mode", () => {
    const newSource = setup("rectangle", undefined, {newSource: true, showOther: true, saved: undefined});
    const existing = setup("rectangle", undefined, {newSource: false, showOther: true, saved: "hideAllAnswerOne"});
    assert.equal(newSource.editor.getConfig().frontMode, "hideCurrent");
    assert.equal(existing.editor.getConfig().frontMode, "hideAllAnswerOne");
    assert.equal(existing.control("imageFrontMode").checked, true);
    newSource.editor.destroy();
    existing.editor.destroy();
});

for (const [type, pointCount] of [["rectangle", 4], ["ellipse", 32], ["polygon", 4]] as const) {
    test(`rotation preserves ${type} identity and metadata with only normalized polygon geometry`, () => {
        const state = setup(type);
        state.frame();
        const at = (x: number, y: number) => ({
            clientX: 20 + x * 480, clientY: 30 + y * 240, pointerId: 1, button: 0,
        });
        state.canvas.emit("pointerdown", at(.25, .4));
        state.canvas.emit("pointerup", at(.25, .4));
        state.labelInput.value = "External landmark";
        state.labelInput.emit("input");
        state.answerInput.value = "Mercury";
        state.answerInput.emit("input");
        state.explanationSearch.emit("click");
        state.canvas.emit("pointerdown", at(.25, .2 - 22 / 240));
        state.canvas.emit("pointerup", at(.4, .4));
        const config = state.editor.getConfig();
        const shape = config.shapes[0];
        assert.equal(shape.id, "existing");
        assert.equal(config.groups[0].id, "group");
        assert.equal(config.groups[0].shapeIDs[0], shape.id);
        assert.equal(shape.type, "polygon");
        assert.equal(shape.points.length, pointCount);
        assert.notEqual(shape.points[0].x, .1);
        assert.equal(shape.x, undefined);
        assert.equal(shape.y, undefined);
        assert.equal(shape.width, undefined);
        assert.equal(shape.height, undefined);
        assert.equal(shape.label, "External landmark");
        assert.equal(shape.answer, "Mercury");
        assert.equal(shape.explanationBlockID, "20261128123000-abcdefg");
        assert.ok(shape.points.every(({x, y}: {x: number, y: number}) => x >= 0 && x <= 1 && y >= 0 && y <= 1));
        state.editor.destroy();
    });
}

test("text inputs retain native undo and redo while the canvas handles shape undo", () => {
    const state = setup();
    state.frame();
    state.chooseTool("edit");
    const at = (x: number, y: number) => ({
        clientX: 20 + x * 480, clientY: 30 + y * 240, pointerId: 1, button: 0,
    });
    state.canvas.emit("pointerdown", at(.25, .4));
    state.canvas.emit("pointerup", at(.25, .4));
    state.answerInput.value = "Mercury";
    state.answerInput.emit("input");
    const before = state.editor.getConfig();
    const sendUndo = (target: Control, modifier: string, shiftKey: boolean) => {
        let prevented = false;
        let stopped = false;
        state.document.emit("keydown", {
            target, key: shiftKey ? "Z" : "z", [modifier]: true, shiftKey,
            preventDefault: () => { prevented = true; },
            stopPropagation: () => { stopped = true; },
        });
        assert.equal(prevented, target === state.canvas);
        assert.equal(stopped, target === state.canvas);
    };
    for (const target of [state.labelInput, state.answerInput]) {
        for (const modifier of ["ctrlKey", "metaKey"]) {
            for (const shiftKey of [true, false]) {
                sendUndo(target, modifier, shiftKey);
                assert.deepEqual(state.editor.getConfig(), before);
            }
        }
    }
    sendUndo(state.canvas, "ctrlKey", true);
    assert.deepEqual(state.editor.getConfig(), before);
    sendUndo(state.canvas, "ctrlKey", false);
    assert.equal(state.editor.getConfig().shapes[0].answer, undefined);
    state.editor.destroy();
});

test("editing and rotating reopened edge masks uses omitted zero origins", () => {
    const cases = [
        {type: "rectangle", origin: {y: .2}, x: 0, y: .2},
        {type: "ellipse", origin: {x: .1}, x: .1, y: 0},
        {type: "rectangle", origin: {}, x: 0, y: 0},
    ];
    for (const {type, origin, x, y} of cases) {
        const state = setup(type, origin);
        state.frame();
        const shape = () => state.editor.getConfig().shapes[0];
        assert.equal(shape().x, x);
        assert.equal(shape().y, y);
        const at = (x: number, y: number) => ({
            clientX: 20 + x * 480, clientY: 30 + y * 240, pointerId: 1, button: 0,
        });
        state.canvas.emit("pointerdown", at(x + .15, y + .2));
        state.canvas.emit("pointerup", at(x + .15, y + .2));
        state.canvas.emit("pointerdown", at(x + .15, y + .2));
        state.canvas.emit("pointerup", at(x + .20, y + .3));
        const moved = shape();
        assert.ok(Math.abs(moved.x - (x + .05)) < 1e-9);
        assert.ok(Math.abs(moved.y - (y + .10)) < 1e-9);
        state.answerInput.value = "Edge mask answer";
        state.answerInput.emit("input");
        state.canvas.emit("pointerdown", at(moved.x + .15, moved.y - 22 / 240));
        state.canvas.emit("pointerup", at(moved.x + .30, moved.y + .2));
        const rotated = shape();
        assert.equal(rotated.type, "polygon");
        assert.equal(rotated.id, "existing");
        assert.equal(rotated.answer, "Edge mask answer");
        assert.ok(rotated.points.every(({x, y}: {x: number, y: number}) => x >= 0 && x <= 1 && y >= 0 && y <= 1));
        state.editor.destroy();
    }
});
