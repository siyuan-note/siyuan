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

test("the dock counts distinct groups and preserves daily note and notebook identity", () => {
    const {count, sections} = getPreRefGroups(groups, notebooks, "", "refCountDESC", true);
    assert.equal(count, 5);
    assert.deepEqual(sections.map(s => [s.id, s.rows.length]), [["a", 4], ["b", 1]]);
    assert.deepEqual(sections[0].rows.map(r => r.group), [groups[2], groups[0], groups[4], groups[3]]);
});

test("the flat list filters titles and supports count and natural name sorting", () => {
    const flat = (sort: Parameters<typeof getPreRefGroups>[3]) =>
        getPreRefGroups(groups, notebooks, "PROJEct", sort, false).sections[0].rows.map(r => r.group);
    assert.deepEqual(flat("refCountDESC"), [groups[1], groups[2], groups[0]]);
    assert.deepEqual(flat("fileNameNatASC"), [groups[2], groups[1], groups[0]]);
    assert.deepEqual(flat("fileNameNatDESC"), [groups[1], groups[0], groups[2]]);
    assert.equal(getPreRefGroups(groups, notebooks, "Project 12", "refCountDESC", true).count, 0);
});
