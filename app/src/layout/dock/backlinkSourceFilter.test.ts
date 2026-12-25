import {describe, it} from "node:test";
import * as assert from "node:assert/strict";
import {loadModule} from "../../testSupport/loadModule";
import {
    createBacklinkSourceFilter,
    getBacklinkSourceFilterParam,
    normalizeBacklinkSourceFilter
} from "./backlinkSourceFilter";

describe("backlink source filter", () => {
    it("keeps membership-only database filters active and clones their conditions", () => {
        const source = {...createBacklinkSourceFilter(), database: {avID: "database", filters: [] as IAVFilter[]}};
        const normalized = getBacklinkSourceFilterParam(source);
        assert.equal(normalized.database.avID, "database");
        normalized.database.filters.push({column: "field", operator: "Is empty", value: {type: "text"}});
        assert.equal(source.database.filters.length, 0);
        delete source.database;
        assert.equal(getBacklinkSourceFilterParam(source), undefined);
    });
    it("omits the default filter", () => {
        assert.equal(getBacklinkSourceFilterParam(createBacklinkSourceFilter()), undefined);
    });

    it("normalizes notebook IDs", () => {
        assert.deepEqual(normalizeBacklinkSourceFilter({
            dailyNote: "only",
            excludedNotebookIDs: ["box-b", "", "box-a", "box-b"],
            excludeSelf: true,
        }), {
            dailyNote: "only",
            excludedNotebookIDs: ["box-a", "box-b"],
            excludeSelf: true,
            excludedRefDefIDs: [],
        });
    });

    it("keeps reference-only filters and normalizes IDs", () => {
        const id = "20260909120000-abcdefg";
        const filter = getBacklinkSourceFilterParam({
            ...createBacklinkSourceFilter(), excludedRefDefIDs: [id, "", "invalid", id],
        });
        assert.deepEqual(filter.excludedRefDefIDs, [id]);
    });
});

it("tag source filters preserve an explicit opt-out for a virtual parent", () => {
    const filter = createBacklinkSourceFilter();
    for (const referenceKind of ["tag", "block"] as const) {
        for (const includeSubtags of [false, true]) {
            const source = {...filter, referenceKind, includeSubtags};
            assert.deepEqual(getBacklinkSourceFilterParam(source), source);
        }
    }
    assert.equal(getBacklinkSourceFilterParam(filter), undefined);
});

describe("tag backlink scope", () => {
    it("remembers each tag, resets only the current one, and ignores settings while disabled", async () => {
        const editor = {tagAsRef: true};
        const storage = {subtags: {"tag:A": false, "tag:B": true}};
        const requests: unknown[] = [];
        const saves: unknown[] = [];
        const {BacklinkContent} = loadModule<typeof import("./BacklinkContent")>("src/layout/dock/BacklinkContent.ts", {
            window: {siyuan: {config: {editor}, storage}},
            require: (id: string) => ({
                "../Model": {Model: class {}},
                "../../constants": {Constants: {LOCAL_TAG_SUBTAGS: "subtags"}},
                "../../protyle/util/compatibility": {setStorageVal: (key: string, value: unknown) => saves.push([key, value])},
                "../../util/fetch": {fetchPost: (_url: string, data: unknown, respond: (result: unknown) => void) => {
                    requests.push(data);
                    respond({code: 0, data: {direct: false}});
                }},
            }[id] ?? {}),
        });
        let searches = 0;
        const panel = Object.assign(Object.create(BacklinkContent.prototype), {
            blockId: "tag:A", viewStateGeneration: 0, sourceFilter: createBacklinkSourceFilter(), mentionCache: new Map(),
            clearReadingAnchorTimers: () => {}, updateSourceFilterButton: () => {}, searchBacklinks: () => searches++,
        });
        panel.refreshTagScope();
        await panel.viewStateReady;
        assert.equal(panel.sourceFilter.includeSubtags, false);
        editor.tagAsRef = false;
        panel.refreshTagScope();
        await panel.viewStateReady;
        assert.equal(panel.sourceFilter.includeSubtags, undefined);
        assert.equal(requests.length, 0);
        editor.tagAsRef = true;
        panel.refreshTagScope(true);
        await panel.viewStateReady;
        assert.equal(panel.sourceFilter.includeSubtags, true);
        assert.deepEqual(JSON.parse(JSON.stringify(requests)), [{label: "A", directOnly: true}]);
        assert.deepEqual(JSON.parse(JSON.stringify(saves)), [["subtags", {"tag:B": true}]]);
        panel.blockId = "document";
        panel.refreshTagScope(true);
        assert.equal(searches, 3);
    });
});
