import * as assert from "node:assert/strict";
import {test} from "node:test";
import {getPreRefGroups} from "./preRefList";

const notebooks = [{id: "a", name: "Work"}, {id: "b", name: "Research"},
    {id: "c", name: "Closed", closed: true}, {id: "d", name: "Secret", encrypted: true, unlocked: true}];
const groups = [
    {notebook: "a", kind: "document", value: "Project 10", count: 3},
    {notebook: "b", kind: "document", value: "Project 10", count: 7},
    {notebook: "a", kind: "document", value: "Project 2", count: 3},
    {notebook: "a", kind: "document", value: "2027-01-01", count: 1},
    {notebook: "a", kind: "dailyNote", value: "2027-01-01", count: 1},
    {notebook: "c", kind: "document", value: "Project 11", count: 42},
    {notebook: "d", kind: "document", value: "Project 12", count: 51},
];

test("the dock lists targets from all open regular notebooks together and preserves their identity", () => {
    const rows = getPreRefGroups(groups, notebooks, "", "refCountDESC");
    assert.deepEqual(rows.map(row => row.group), [groups[1], groups[2], groups[0], groups[4], groups[3]]);
    assert.deepEqual(rows.filter(row => row.group.value === "Project 10").map(row => row.notebook), ["Research", "Work"]);
});

test("the flat list filters titles and supports count and natural name sorting", () => {
    const flat = (sort: Parameters<typeof getPreRefGroups>[3]) =>
        getPreRefGroups(groups, notebooks, "PROJEct", sort).map(r => r.group);
    assert.deepEqual(flat("refCountDESC"), [groups[1], groups[2], groups[0]]);
    assert.deepEqual(flat("fileNameNatASC"), [groups[2], groups[1], groups[0]]);
    assert.deepEqual(flat("fileNameNatDESC"), [groups[1], groups[0], groups[2]]);
    assert.equal(getPreRefGroups(groups, notebooks, "Project 12", "refCountDESC").length, 0);
});
