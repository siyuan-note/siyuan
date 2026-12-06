import assert from "node:assert/strict";
import {test} from "node:test";
import {formatBuiltinAIMoney} from "./builtinMoney";

test("managed AI amounts keep arbitrary-precision units and signed sub-cent balances", () => {
    assert.equal(formatBuiltinAIMoney("9007199254740993", true), "¥90071992.54740993");
    assert.equal(formatBuiltinAIMoney("9007199254740993"), "¥90071992.54");
    assert.equal(formatBuiltinAIMoney("-25000000"), "−¥0.25");
    assert.equal(formatBuiltinAIMoney("275000000"), "¥2.75");
    assert.equal(formatBuiltinAIMoney("1199000000"), "¥11.99");
    assert.equal(formatBuiltinAIMoney("-1"), "−¥<0.01");
    assert.equal(formatBuiltinAIMoney("-1", true), "−¥0.00000001");
    assert.equal(formatBuiltinAIMoney("0"), "¥0.00");
});
