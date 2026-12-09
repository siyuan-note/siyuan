import {describe, it} from "node:test";
import * as assert from "node:assert/strict";
import {
    deferFlashcardV2QueueCard, flashcardV2QueueBreakdown, refreshFlashcardV2Queue,
    selectFlashcardV2LearnAhead, selectFlashcardV2Queue, selectFlashcardV2Reinforcement, snapshotFlashcardV2Queue,
} from "./flashcardV2Queue";

const card = (id: string, status = "queued", repeatDue = 0, generationStatus = "active", state = "new") => ({
    card: {id, generationStatus}, sessionCard: {status}, repeatDue, reviewState: {state},
});

describe("flashcardV2Queue", () => {
    it("freezes management order with due repeats, deferred cards and finished cards", () => {
        const queue = [card("done", "reviewed"), card("new"), card("due-later", "reviewed", 98),
            card("current", "shown"), card("skipped", "skipped"), card("waiting", "reviewed", 105),
            card("due-first", "reviewed", 95), card("deferred-new"), card("deferred-due", "reviewed", 90),
            {...card("edit-later"), card: {id: "edit-later", generationStatus: "active", editLater: {note: "", updatedAt: 1}}}];
        const deferred = ["deferred-due", "waiting", "deferred-new"];
        const original = JSON.stringify(queue);
        const snapshot = snapshotFlashcardV2Queue(queue, "current", 100, deferred);
        assert.deepEqual(snapshot, ["current", "due-first", "due-later", "new",
            "deferred-due", "deferred-new", "waiting", "done", "skipped", "edit-later"]);
        assert.notDeepEqual(snapshot, snapshotFlashcardV2Queue(queue, "current", 110, deferred));
        assert.equal(snapshot.indexOf("waiting"), 6);
        assert.equal(JSON.stringify(queue), original);
    });

    it("defers cards in order without changing progress, indices or refreshed states", () => {
        const queue = [card("first", "shown"), card("second"), card("third")];
        const deferred: string[] = [];
        const original = JSON.stringify(queue);
        assert.equal(deferFlashcardV2QueueCard(queue, 0, 100, deferred), true);
        assert.equal(selectFlashcardV2Queue(queue, 100, deferred).index, 1);
        assert.equal(deferFlashcardV2QueueCard(queue, 1, 100, deferred), true);
        assert.equal(selectFlashcardV2Queue(queue, 100, deferred).index, 2);
        assert.equal(JSON.stringify(queue), original);
        assert.equal(flashcardV2QueueBreakdown(queue).remaining, 3);
        refreshFlashcardV2Queue(queue, [card("third", "reviewed"), card("second"), card("first", "shown")]);
        assert.equal(selectFlashcardV2Queue(queue, 100, deferred).index, 0);
        assert.deepEqual(queue.map((item) => item.card.id), ["first", "second", "third"]);
        assert.equal(deferFlashcardV2QueueCard(queue, 0, 100, deferred), true);
        assert.deepEqual(deferred, ["second", "first"]);
    });

    it("defers a due repeat behind ready cards and does not loop the last ready card", () => {
        const queue = [card("learning", "reviewed", 50), card("new"), card("waiting", "reviewed", 500)];
        const deferred: string[] = [];
        assert.equal(deferFlashcardV2QueueCard(queue, 0, 100, deferred), true);
        assert.equal(selectFlashcardV2Queue(queue, 100, deferred).index, 1);
        queue[1].sessionCard.status = "reviewed";
        assert.equal(selectFlashcardV2Queue(queue, 100, deferred).index, 0);
        assert.equal(deferFlashcardV2QueueCard(queue, 0, 100, deferred), false);
        assert.equal(deferFlashcardV2QueueCard(queue, 2, 100, deferred), false);
        queue[0].sessionCard.status = "skipped";
        assert.deepEqual(selectFlashcardV2Queue(queue, 100, deferred), {index: -1, nextDue: 500});
    });

    it("excludes edit-later cards even when a pending or repeat status is stale", () => {
        const queue = [{...card("pending"), card: {id: "pending", generationStatus: "active", editLater: {note: "", updatedAt: 1}}},
            card("ready")];
        assert.equal(selectFlashcardV2Queue(queue, 100, ["ready"]).index, 1);
        assert.equal(deferFlashcardV2QueueCard(queue, 1, 100, []), false);
    });

    it("prioritizes due learning cards without consuming them before their due time", () => {
        const queue = [card("learning", "reviewed", 5000), ...Array.from({length: 200}, (_, i) => card(`${i}`))];
        assert.deepEqual(selectFlashcardV2Queue(queue, 4999), {index: 1, nextDue: 5000});
        assert.deepEqual(selectFlashcardV2Queue(queue, 5000), {index: 0, nextDue: 0});
        assert.equal(queue[0].sessionCard.status, "reviewed");
        assert.equal(flashcardV2QueueBreakdown(queue).remaining, 201);
    });

    it("waits for the last learning card and chooses the earliest due repeat", () => {
        const queue = [card("later", "reviewed", 6000), card("earlier", "reviewed", 5000)];
        assert.deepEqual(selectFlashcardV2Queue(queue, 4000), {index: -1, nextDue: 5000});
        assert.deepEqual(selectFlashcardV2Queue(queue, 6000), {index: 1, nextDue: 0});
        refreshFlashcardV2Queue(queue, [card("later", "reviewed"), card("earlier", "reviewed")]);
        assert.deepEqual(selectFlashcardV2Queue(queue, 7000), {index: -1, nextDue: 0});
    });

    it("keeps membership and positions stable while dropping unavailable repeats", () => {
        const queue = [card("first", "reviewed", 5000), card("second"), card("missing")];
        refreshFlashcardV2Queue(queue, [card("outside"), card("second"), card("first", "skipped")]);
        assert.deepEqual(queue.map((item) => item.card.id), ["first", "second", "missing"]);
        assert.deepEqual(selectFlashcardV2Queue(queue, 6000), {index: 1, nextDue: 0});
        assert.equal(flashcardV2QueueBreakdown(queue).skipped, 2);
    });

    it("restores an undone card and excludes skipped, deleted and graduated cards", () => {
        const queue = [card("undone", "reviewed", 5000), card("skipped", "skipped", 1),
            card("deleted", "reviewed", 1, "deleted"), card("graduated", "reviewed")];
        refreshFlashcardV2Queue(queue, [card("undone"), ...queue.slice(1)]);
        assert.deepEqual(selectFlashcardV2Queue(queue, 6000), {index: 0, nextDue: 0});
        assert.equal(queue[0].repeatDue, 0);
    });
});

it("reports pending repeats by state and separates completed and skipped cards", () => {
    const queue = [
        card("queued"), card("learning", "reviewed", 5000, "active", "learning"),
        card("review", "shown", 0, "active", "review"), card("again", "reviewed", 10, "active", "relearning"),
        card("done", "reviewed"), card("skipped", "skipped"),
        card("disabled", "shown", 0, "disabledByTemplate"),
        {...card("edit"), card: {id: "edit", generationStatus: "active", editLater: {note: "", updatedAt: 1}}},
    ];
    assert.deepEqual(flashcardV2QueueBreakdown(queue),
        {total: 8, remaining: 4, completed: 1, skipped: 3, new: 1, learning: 1, review: 1, relearning: 1,
            newCards: {position: 1, total: 2}, oldCards: {position: 3, total: 3}});
});

it("counts the current card once and preserves new and old groups through repeats, skips and undo", () => {
    const initialNewCardIDs = new Set(["new", "skip"]);
    const queue = [card("new"), card("old", "queued", 0, "active", "review"), card("skip")];
    const progress = (index: number) => {
        const {newCards, oldCards} = flashcardV2QueueBreakdown(queue, initialNewCardIDs, index);
        return [newCards, oldCards];
    };
    assert.deepEqual(progress(0), [{position: 1, total: 2}, {position: 0, total: 1}]);
    refreshFlashcardV2Queue(queue, [card("new", "reviewed", 500, "active", "learning"), queue[1], card("skip", "skipped")]);
    assert.deepEqual(progress(1), [{position: 1, total: 1}, {position: 1, total: 1}]);
    assert.deepEqual(progress(0), [{position: 1, total: 1}, {position: 0, total: 1}]);
    queue[0] = card("new", "reviewed", 0, "active", "review");
    assert.deepEqual(progress(0), [{position: 1, total: 1}, {position: 0, total: 1}]);
    queue[0] = card("new");
    assert.deepEqual(progress(1), [{position: 0, total: 1}, {position: 1, total: 1}]);
});

it("interleaves reinforcement retries, spaces siblings, and advances progress only on passing", () => {
    const practice = (id: string, sourceID = id, practiceAttempt = 0) => {
        const item = card(id);
        return {...item, card: {...item.card, sourceID}, sessionCard: {...item.sessionCard, practiceAttempt}};
    };
    const queue = [practice("retry", "shared", 1), practice("sibling", "shared"), practice("first"),
        practice("second"), practice("third"), practice("fourth")];
    assert.equal(selectFlashcardV2Reinforcement(queue).index, 2);
    assert.deepEqual(flashcardV2QueueBreakdown(queue, undefined, 0, true).newCards, {position: 0, total: 6});
    for (const [offset, position] of [2, 1, 3].entries()) {
        assert.equal(selectFlashcardV2Reinforcement(queue).index, position);
        queue[position].sessionCard = {status: "reviewed", practiceAttempt: 2 + offset};
    }
    assert.equal(selectFlashcardV2Reinforcement(queue).index, 0);
    assert.equal(selectFlashcardV2Reinforcement(queue, ["retry"]).index, 4);
    assert.deepEqual(flashcardV2QueueBreakdown(queue, undefined, 0, true).newCards, {position: 3, total: 6});
    assert.equal(selectFlashcardV2Reinforcement([queue[0]]).index, 0);
    assert.equal(selectFlashcardV2Reinforcement([queue[0], practice("other", "shared")]).index, 1);
    queue[0].sessionCard.status = "skipped";
    assert.equal(selectFlashcardV2Reinforcement([queue[0]]).index, -1);
});

it("offers same-day learning repeats early and prefers a different card from the last answer", () => {
    const now = new Date(2026, 11, 5, 12).getTime();
    const due = (id: string, repeatDue: number, lastReview = now - 1000) => {
        const item = card(id, "reviewed", repeatDue);
        return {...item, reviewState: {...item.reviewState, lastReview}};
    };
    const queue = [due("previous", now + 100), due("another", now + 300), due("next-day", now + 86400000),
        due("yesterday", now + 50, now - 86400000), due("ordinary", 0)];
    assert.deepEqual(selectFlashcardV2Queue(queue, now), {index: -1, nextDue: now + 50});
    assert.equal(selectFlashcardV2LearnAhead(queue, now, "previous"), 1);
    assert.equal(selectFlashcardV2LearnAhead([queue[0]], now, "previous"), 0);
    assert.equal(selectFlashcardV2LearnAhead(queue.slice(2), now), -1);
});
