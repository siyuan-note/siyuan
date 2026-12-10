import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../testSupport/loadModule";
import type {IFlashcardQueryAST} from "./flashcardV2Query";

interface IRequest {
    reviewSetID?: string;
    query: IFlashcardQueryAST;
    options: {includeBuried: boolean; includeSuspended: boolean; includePaused: boolean};
}

const availability = (fetchSyncPost: (route: string, request: IRequest) => unknown) =>
    loadModule<typeof import("./flashcardV2ReinforceScope")>("src/card/flashcardV2ReinforceScope.ts", {
        require: () => ({fetchSyncPost}),
    }).flashcardV2ReinforcementAvailability;

test("global and merged-deck probes use a single predicate without an invalid and group", async () => {
    const requests: (string | undefined)[] = [];
    const probe = availability((route, request) => {
        assert.equal(request.query.root.operator, "predicate");
        assert.equal(request.query.root.field, "editLater");
        assert.equal(request.query.root.value, false);
        requests.push(request.reviewSetID);
        if (route.endsWith("queryCards")) { return {code: 0, data: {cards: [{}]}}; }
        return {code: 0, data: {total: request.reviewSetID === "match" ? 1 : 0}};
    });
    const signal = new AbortController().signal;
    assert.equal(await probe("", {reviewMode: "normal"}, signal), "available");
    assert.equal(await probe("", {reviewMode: "normal", reviewSetIDs: ["empty", "match", "unneeded"]}, signal), "available");
    assert.deepEqual(requests, [undefined, "empty", "match"]);
});

test("a filtered deck probe intersects its query and selected cards and detects inactive cards", async () => {
    const passes: boolean[] = [];
    const probe = availability((route, request) => {
        assert.equal(route, "/api/flashcard/previewReviewSet");
        assert.equal(request.reviewSetID, "deck");
        assert.equal(request.query.root.operator, "and");
        assert.equal(request.query.root.children.length, 3);
        assert.equal(request.query.root.children[1].field, "cardID");
        assert.equal(request.query.root.children[2].field, "rootID");
        const {includeBuried, includePaused, includeSuspended} = request.options;
        assert.equal(includeBuried, includePaused);
        assert.equal(includePaused, includeSuspended);
        passes.push(includePaused);
        return {code: 0, data: {total: includePaused ? 1 : 0}};
    });
    const query: IFlashcardQueryAST = {version: 1, root: {operator: "predicate", field: "rootID", comparator: "equal", value: "doc"}};
    const signal = new AbortController().signal;
    assert.equal(await probe("deck", {reviewMode: "normal", cardIDs: ["card"], query}, signal), "inactive");
    assert.equal(await probe("deck", {reviewMode: "normal", cardIDs: [], query}, signal), undefined);
    assert.deepEqual(passes, [false, true]);
});
