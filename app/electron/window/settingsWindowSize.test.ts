import * as assert from "node:assert/strict";
import {test} from "node:test";
import {computeDefaultSettingsWindowSize} from "./settingsWindowSize";

const workArea = {x: 0, y: 0, width: 1920, height: 1040};

test("default settings window matches the inline dialog and follows UI zoom", () => {
    const content = {...workArea, height: 1080};
    assert.deepEqual(computeDefaultSettingsWindowSize(content, workArea, 1), {x: 320, y: 54, width: 1280, height: 972});
    assert.equal(computeDefaultSettingsWindowSize(content, workArea, 0.75).width, 960);
    assert.equal(computeDefaultSettingsWindowSize({...content, width: 1300}, workArea, 1.25).width, 1125);
});

test("default settings window stays inside the owner's display work area", () => {
    const left = {x: -1024, y: 40, width: 1024, height: 700};
    assert.deepEqual(computeDefaultSettingsWindowSize(workArea, left, 1), left);
    assert.deepEqual(computeDefaultSettingsWindowSize({x: -1100, y: -120, width: 800, height: 600}, left, 1),
        {x: -1024, y: 40, width: 720, height: 540});
});

test("default settings window keeps a usable minimum in a small main window", () => {
    assert.deepEqual(computeDefaultSettingsWindowSize({...workArea, width: 500, height: 380}, workArea, 1),
        {x: 4, y: 2, width: 493, height: 376});
});
