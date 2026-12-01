import * as assert from "node:assert/strict";
import {test} from "node:test";
import {join} from "node:path";
import {loadModule} from "../testSupport/loadModule";
import type {AttributeCatalog} from "./catalog";

const catalog = loadModule<typeof import("./catalog")>(join(__dirname, "catalog.ts"), {
    require: (name: string) => name === "../constants" ? {Constants: {CUSTOM_SY_GLOBAL_PREFIX: "custom-sy-global-"}} : {},
});

test("a diamond inherits a field once and equal display names remain distinct", () => {
    const types = [
        {id: "root", name: "Root", fields: ["weight"], parents: []},
        {id: "left", name: "Coin", fields: ["local"], parents: ["root"]},
        {id: "right", name: "Coin", fields: ["weight"], parents: ["root"]},
        {id: "item", name: "Item", fields: [], parents: ["left", "right"]},
    ];
    const result = catalog.inheritedFields({spec: 1, revision: "", fields: [], types}, ["item", "left"]);
    assert.deepEqual([...result.keys()], ["weight", "local"]);
    assert.deepEqual(Array.from(result.get("weight")), ["root", "right"]);
    types[1].fields = [];
    assert.equal(catalog.inheritedFields({types} as AttributeCatalog, ["item"]).has("local"), false);
});

test("text mappings retain the existing IAL and asset fields carry an independent stable name", () => {
    assert.equal(catalog.attributeName({id: "field", type: "text", name: "Alias", attribute: "alias"}), "alias");
    assert.equal(catalog.attributeName({id: "field", type: "mAsset", name: "Photos"}), "custom-sy-global-masset-field");
});
