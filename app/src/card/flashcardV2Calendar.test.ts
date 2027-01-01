import {describe, it} from "node:test";
import * as assert from "node:assert/strict";
import {flashcardV2DueAfterDays, flashcardV2DueBatches, flashcardV2LocalDateTime, flashcardV2ReviewDay} from "./flashcardV2Calendar";

describe("flashcardV2Calendar", () => {
    it("keeps a single due time by default and splits each day at the batch limit", () => {
        const cards = Array.from({length: 697}, (_, index) => String(index));
        const due = new Date(2027, 0, 4, 10, 15).getTime();
        const uniform = flashcardV2DueBatches(cards, due, 200);
        assert.deepEqual(uniform.map(batch => batch.cardIDs.length), [200, 200, 200, 97]);
        assert.ok(uniform.every(batch => batch.due === due));
        const spread = flashcardV2DueBatches(cards, due, 200, new Date(2027, 0, 2).getTime());
        assert.deepEqual(spread.flatMap(batch => batch.cardIDs), cards);
        assert.deepEqual(spread.map(batch => batch.cardIDs.length), [200, 32, 200, 32, 200, 33]);
        assert.deepEqual(spread.map(batch => new Date(batch.due).getDate()), [2, 2, 3, 3, 4, 4]);
        assert.deepEqual(flashcardV2DueBatches(cards, due, 200, due), uniform);
    });

    it("covers both ends of a longer range without empty batches", () => {
        const start = new Date(2026, 11, 30).getTime();
        const end = new Date(2027, 0, 5, 16, 30).getTime();
        const batches = flashcardV2DueBatches(["a", "b", "c"], end, 200, start);
        assert.deepEqual(batches.map(batch => flashcardV2LocalDateTime(batch.due)),
            ["2026-12-30T16:30", "2027-01-02T16:30", "2027-01-05T16:30"]);
        assert.deepEqual(flashcardV2DueBatches(["a"], end, 1), [{cardIDs: ["a"], due: end}]);
    });

    it("uses local calendar midnights across daylight saving changes", () => {
        const previous = process.env.TZ;
        process.env.TZ = "America/New_York";
        try {
            const spread = flashcardV2DueBatches(["a", "b", "c"], Date.parse("2026-03-09T10:15:00-04:00"),
                200, Date.parse("2026-03-07T00:00:00-05:00"));
            assert.deepEqual(spread.map(batch => flashcardV2LocalDateTime(batch.due)),
                ["2026-03-07T10:15", "2026-03-08T10:15", "2026-03-09T10:15"]);
            const spring = flashcardV2ReviewDay(Date.parse("2026-03-08T12:00:00-04:00"));
            assert.equal(spring.reviewDayStart, Date.parse("2026-03-08T00:00:00-05:00"));
            assert.equal(spring.reviewDayEnd, Date.parse("2026-03-09T00:00:00-04:00"));
            assert.equal(spring.reviewDayEnd - spring.reviewDayStart, 23 * 3600000);
            const autumn = flashcardV2ReviewDay(Date.parse("2026-11-01T12:00:00-05:00"));
            assert.equal(autumn.reviewDayStart, Date.parse("2026-11-01T00:00:00-04:00"));
            assert.equal(autumn.reviewDayEnd, Date.parse("2026-11-02T00:00:00-05:00"));
            assert.equal(autumn.reviewDayEnd - autumn.reviewDayStart, 25 * 3600000);
            const tomorrow = flashcardV2DueAfterDays(Date.parse("2026-03-07T10:15:42-05:00"), 1);
            assert.equal(tomorrow, Date.parse("2026-03-08T10:15:00-04:00"));
            assert.equal(flashcardV2LocalDateTime(tomorrow), "2026-03-08T10:15");
            assert.equal(flashcardV2DueAfterDays(Date.parse("2026-10-31T10:15:00-04:00"), 3),
                Date.parse("2026-11-03T10:15:00-05:00"));
        } finally {
            if (previous === undefined) {
                delete process.env.TZ;
            } else {
                process.env.TZ = previous;
            }
        }
    });
});
