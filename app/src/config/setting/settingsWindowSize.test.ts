import * as assert from "node:assert/strict";
import {test} from "node:test";
import {computeDefaultSettingsWindowSize} from "./settingsWindowSize";

test("default settings window matches the inline dialog in a large window", () => {
    assert.deepEqual(computeDefaultSettingsWindowSize(1920, 1080, 1920, 1040), {width: 1280, height: 972});
});

test("default settings window is bounded by the display work area", () => {
    assert.deepEqual(computeDefaultSettingsWindowSize(1920, 1080, 1024, 700), {width: 1024, height: 700});
});

test("default settings window keeps a usable minimum in a small main window", () => {
    const size = computeDefaultSettingsWindowSize(800, 600, 1600, 900);
    assert.deepEqual(size, {width: 720, height: 540});
    assert.deepEqual(computeDefaultSettingsWindowSize(300, 200, 1600, 900), {width: 493, height: 376});
});
