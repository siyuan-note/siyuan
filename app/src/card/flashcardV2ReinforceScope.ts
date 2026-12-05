import {fetchSyncPost} from "../util/fetch";
import type {IFlashcardQueryExpression} from "./flashcardV2Query";
import type {IFlashcardV2ReviewSessionOptions} from "./flashcardV2Session";

export const flashcardV2ReinforcementAvailability = async (reviewSetID: string, scope: IFlashcardV2ReviewSessionOptions,
    signal: AbortSignal): Promise<"available" | "inactive" | undefined> => {
    const children: IFlashcardQueryExpression[] = [
        {operator: "predicate", field: "editLater", comparator: "equal", value: false},
    ];
    if (scope.cardIDs) {
        if (!scope.cardIDs.length) { return; }
        children.push({operator: "predicate", field: "cardID", comparator: "in", value: scope.cardIDs});
    }
    if (scope.query) { children.push(scope.query.root); }
    const root: IFlashcardQueryExpression = children.length === 1 ? children[0] : {operator: "and", children};
    const query = {version: 1, root};
    const now = Date.now();
    const setIDs = reviewSetID ? [reviewSetID] : scope.reviewSetIDs;
    const hasCards = async (includeInactiveStates: boolean) => {
        const options = {
            now, limit: 1, includeBuried: includeInactiveStates, includeSuspended: includeInactiveStates,
            includePaused: includeInactiveStates,
        };
        if (setIDs?.length) {
            for (const id of setIDs) {
                if (signal.aborted) { return false; }
                const result = await fetchSyncPost("/api/flashcard/previewReviewSet", {
                    reviewSetID: id, query, options,
                }, undefined, true, signal);
                if (result.code === 0 && result.data.total > 0) { return true; }
            }
            return false;
        }
        const result = await fetchSyncPost("/api/flashcard/queryCards", {query, options}, undefined, true, signal);
        return result.code === 0 && result.data.cards.length > 0;
    };
    if (await hasCards(false)) { return "available"; }
    if (!signal.aborted && await hasCards(true)) { return "inactive"; }
};
