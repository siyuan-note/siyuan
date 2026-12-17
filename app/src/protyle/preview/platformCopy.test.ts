import * as assert from "node:assert/strict";
import {before, describe, it} from "node:test";

let applyImageLayout: typeof import("./platformCopy").applyImageLayout;
let buildExpandedTableGrid: typeof import("./platformCopy").buildExpandedTableGrid;
let getPlatformListMarker: typeof import("./platformCopy").getPlatformListMarker;
let getWechatCodeLines: typeof import("./platformCopy").getWechatCodeLines;

before(async () => {
    Object.assign(globalThis, {NODE_ENV: "test", SIYUAN_VERSION: "test"});
    ({applyImageLayout, buildExpandedTableGrid, getPlatformListMarker, getWechatCodeLines} = await import("./platformCopy"));
});

interface ITestCell {
    colSpan: number;
    id: string;
    rowSpan: number;
}

const createCell = (id: string, rowSpan = 1, colSpan = 1): ITestCell => ({
    colSpan,
    id,
    rowSpan,
});

describe("getPlatformListMarker", () => {
    it("uses stable markers for nested ordered and unordered lists", () => {
        assert.equal(getPlatformListMarker(true, 3, 0), "3. ");
        assert.equal(getPlatformListMarker(true, 3, 1), "3) ");
        assert.equal(getPlatformListMarker(true, 27, 2), "AA. ");
        assert.equal(getPlatformListMarker(true, 4, 3), "d. ");
        assert.equal(getPlatformListMarker(true, 9, 4), "ix. ");
        assert.equal(getPlatformListMarker(false, 1, 0), "• ");
        assert.equal(getPlatformListMarker(false, 1, 4), "• ");
    });

    it("uses the task state instead of the list marker", () => {
        assert.equal(getPlatformListMarker(false, 1, 0, "checked"), "✅ ");
        assert.equal(getPlatformListMarker(true, 1, 0, "unchecked"), "▢ ");
    });
});

describe("getWechatCodeLines", () => {
    it("preserves indentation, repeated spaces, tabs and trailing lines", () => {
        const nbsp = "\u00A0";
        assert.deepEqual(getWechatCodeLines("  a b  \n\tc\n"), [
            `${nbsp}${nbsp}a b${nbsp}${nbsp}`,
            `${nbsp}${nbsp}${nbsp}${nbsp}c`,
            "",
        ]);
    });

    it("keeps single spaces inside a line breakable", () => {
        assert.deepEqual(getWechatCodeLines("const value = 1;"), ["const value = 1;"]);
    });
});

describe("applyImageLayout", () => {
    interface IFakeStyle {
        cssText: string;
        display: string;
        marginLeft: string;
        marginRight: string;
        maxWidth: string;
        textAlign: string;
        width: string;
    }

    const createElement = (style: Partial<IFakeStyle> = {}): HTMLElement => ({
        style: {
            cssText: "", display: "", marginLeft: "", marginRight: "", maxWidth: "", textAlign: "", width: "",
            ...style,
        },
    }) as unknown as HTMLElement;

    const createImage = (containerStyle: Partial<IFakeStyle>): HTMLImageElement => ({
        parentElement: createElement(containerStyle),
    }) as unknown as HTMLImageElement;

    const createTargetImage = (style: Partial<IFakeStyle> = {}): HTMLImageElement =>
        createElement(style) as HTMLImageElement;

    it("keeps the upload max-width on a copied image", () => {
        const target = createTargetImage();
        applyImageLayout(createElement({textAlign: "center"}), createImage({maxWidth: "calc(60% - 8px)"}), target);

        assert.equal(target.style.maxWidth, "calc(60% - 8px)");
        assert.equal(target.style.width, "");
        assert.equal(target.style.display, "block");
        assert.equal(target.style.marginLeft, "auto");
        assert.equal(target.style.marginRight, "auto");
    });

    it("keeps the upload max-width inside a copied figure", () => {
        const target = createTargetImage();
        const figure = createElement();
        applyImageLayout(createElement({cssText: "text-align: center;", textAlign: "center"}),
            createImage({maxWidth: "calc(25% - 8px)"}), target, figure);

        assert.equal(target.style.maxWidth, "calc(25% - 8px)");
        assert.equal(figure.style.cssText, "text-align: center;");
        assert.equal(target.style.display, "", "the figure carries the image alignment");
    });

    it("copies a manual width without the removed max-width", () => {
        const target = createTargetImage();
        applyImageLayout(createElement(), createImage({width: "calc(40% - 8px)"}), target);

        assert.equal(target.style.width, "calc(40% - 8px)");
        assert.equal(target.style.maxWidth, "");
    });
});

describe("buildExpandedTableGrid", () => {
    it("fills every position covered by merged cells", () => {
        const merged = createCell("merged", 2, 2);
        const top = createCell("top");
        const bottom = createCell("bottom");
        const grid = buildExpandedTableGrid([
            [merged, top],
            [bottom],
        ]);

        assert.deepEqual(grid.map(row => row.map(cell => cell?.id)), [
            ["merged", "merged", "top"],
            ["merged", "merged", "bottom"],
        ]);
    });

    it("supports row spans that continue through all remaining rows", () => {
        const merged = createCell("merged", 0);
        const first = createCell("first");
        const second = createCell("second");
        const third = createCell("third");
        const grid = buildExpandedTableGrid([
            [merged, first],
            [second],
            [third],
        ]);

        assert.deepEqual(grid.map(row => row.map(cell => cell?.id)), [
            ["merged", "first"],
            ["merged", "second"],
            ["merged", "third"],
        ]);
    });
});
