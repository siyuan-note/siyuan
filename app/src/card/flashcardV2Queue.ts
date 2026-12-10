import {flashcardV2ReviewDay} from "./flashcardV2Calendar";
import type {IFlashcardV2EditLater} from "./flashcardV2EditLater";

interface IQueueCard {
    card: {id: string, sourceID?: string, generationStatus: string, editLater?: IFlashcardV2EditLater};
    sessionCard: {status: string, practiceAttempt?: number};
    repeatDue?: number;
}

const isQueueCardReady = (item: IQueueCard, now: number) => item.card.generationStatus === "active" &&
    !item.card.editLater && (item.sessionCard.status === "queued" || item.sessionCard.status === "shown" ||
        item.sessionCard.status === "reviewed" && !!item.repeatDue && item.repeatDue <= now);

// 打开管理页时固定本轮顺序，重学到点后也不改变后续分页的偏移。
export const snapshotFlashcardV2Queue = (queue: readonly IQueueCard[], currentID: string, now: number,
                                        deferred: readonly string[]) => {
    const deferredIDs = new Set(deferred);
    const readyDeferred = new Set<string>();
    const pending: string[] = [];
    const repeats: IQueueCard[] = [];
    const finished: string[] = [];
    for (const item of queue) {
        const id = item.card.id;
        if (id === currentID) { continue; }
        if (isQueueCardReady(item, now)) {
            if (deferredIDs.has(id)) {
                readyDeferred.add(id);
            } else if (item.sessionCard.status === "reviewed") {
                repeats.push(item);
            } else {
                pending.push(id);
            }
        } else if (item.card.generationStatus === "active" && !item.card.editLater &&
            item.sessionCard.status === "reviewed" && item.repeatDue > now) {
            repeats.push(item);
        } else {
            finished.push(id);
        }
    }
    repeats.sort((left, right) => left.repeatDue - right.repeatDue);
    return [currentID, ...repeats.filter(item => item.repeatDue <= now).map(item => item.card.id),
        ...pending, ...deferred.filter(id => readyDeferred.has(id)),
        ...repeats.filter(item => item.repeatDue > now).map(item => item.card.id), ...finished];
};

// 保留队列索引供撤销使用，稍后再学只记录本轮的出场顺序。
export const deferFlashcardV2QueueCard = (queue: IQueueCard[], index: number, now: number, deferred: string[]) => {
    if (!queue[index] || !isQueueCardReady(queue[index], now) ||
        !queue.some((item, position) => position !== index && isQueueCardReady(item, now))) {
        return false;
    }
    const cardID = queue[index].card.id;
    const previous = deferred.indexOf(cardID);
    if (previous >= 0) {
        deferred.splice(previous, 1);
    }
    deferred.push(cardID);
    return true;
};

// 只在切换卡片时选择已到期的重学卡，保留普通卡片的原始顺序。
export const selectFlashcardV2Queue = (queue: readonly IQueueCard[], now: number, deferred: readonly string[] = []) => {
    const deferredIDs = new Set(deferred);
    let index = -1;
    let nextDue = 0;
    queue.forEach((item, position) => {
        if (item.card.generationStatus !== "active" || item.card.editLater ||
            item.sessionCard.status !== "reviewed" || !item.repeatDue) {
            return;
        }
        if (item.repeatDue <= now) {
            if (deferredIDs.has(item.card.id)) {
                return;
            }
            if (index < 0 || item.repeatDue < queue[index].repeatDue) {
                index = position;
            }
        } else if (!nextDue || item.repeatDue < nextDue) {
            nextDue = item.repeatDue;
        }
    });
    if (index < 0) {
        index = queue.findIndex((item) => item.card.generationStatus === "active" && !item.card.editLater &&
            !deferredIDs.has(item.card.id) &&
            (item.sessionCard.status === "queued" || item.sessionCard.status === "shown"));
    }
    if (index < 0) {
        for (const cardID of deferred) {
            index = queue.findIndex((item) => item.card.id === cardID && isQueueCardReady(item, now));
            if (index >= 0) {
                break;
            }
        }
    }
    return {index, nextDue};
};

// 重来后优先间隔三次作答，短队列按最早重来的顺序继续，并尽量避开上一卡的同源卡。
export const selectFlashcardV2Reinforcement = (queue: readonly IQueueCard[], deferred: readonly string[] = []) => {
    const pending: number[] = [];
    let lastAttempt = 0;
    let lastSourceID: string | undefined;
    queue.forEach((item, index) => {
        const attempt = item.sessionCard.practiceAttempt ?? 0;
        if (attempt > lastAttempt) {
            lastAttempt = attempt;
            lastSourceID = item.card.sourceID;
        }
        if (item.card.generationStatus === "active" && !item.card.editLater &&
            (item.sessionCard.status === "queued" || item.sessionCard.status === "shown")) {
            pending.push(index);
        }
    });
    const deferredIDs = new Set(deferred);
    const available = pending.filter(index => !deferredIDs.has(queue[index].card.id));
    if (!available.length) {
        const pendingIDs = new Map(pending.map(index => [queue[index].card.id, index]));
        for (const cardID of deferred) {
            const index = pendingIDs.get(cardID);
            if (index !== undefined) { return {index, nextDue: 0}; }
        }
        return {index: -1, nextDue: 0};
    }
    const differentSource = lastSourceID && available.filter(index => queue[index].card.sourceID !== lastSourceID);
    const candidates = differentSource && differentSource.length ? differentSource : available;
    let firstUnrated = -1;
    let oldestRetry = -1;
    let oldestAttempt = Infinity;
    for (const index of candidates) {
        const attempt = queue[index].sessionCard.practiceAttempt ?? 0;
        if (attempt === 0) {
            if (firstUnrated < 0) { firstUnrated = index; }
        } else if (attempt < oldestAttempt) {
            oldestRetry = index;
            oldestAttempt = attempt;
        }
    }
    const index = lastAttempt - oldestAttempt >= 3 || firstUnrated < 0 ? oldestRetry : firstUnrated;
    return {index, nextDue: 0};
};

type ILearningQueueCard = IQueueCard & {reviewState?: {lastReview?: number}};

export const canLearnFlashcardV2Ahead = (item: ILearningQueueCard, now: number) => {
    const {reviewDayStart, reviewDayEnd} = flashcardV2ReviewDay(now);
    return item.card.generationStatus === "active" && !item.card.editLater && item.sessionCard.status === "reviewed" &&
        item.repeatDue > now && item.repeatDue < reviewDayEnd && item.reviewState?.lastReview >= reviewDayStart;
};

export const selectFlashcardV2LearnAhead = (queue: readonly ILearningQueueCard[], now: number, previousCardID?: string) => {
    let next = -1;
    let previous = -1;
    queue.forEach((item, index) => {
        if (!canLearnFlashcardV2Ahead(item, now)) { return; }
        if (item.card.id === previousCardID) {
            previous = index;
        } else if (next < 0 || item.repeatDue < queue[next].repeatDue) {
            next = index;
        }
    });
    return next < 0 ? previous : next;
};

// 刷新仅更新本次会话的成员，不把范围外的卡片加入队列。
export const refreshFlashcardV2Queue = <T extends IQueueCard>(queue: T[], refreshed: T[]) => {
    const byID = new Map(refreshed.map((item) => [item.card.id, item]));
    queue.forEach((item, index) => {
        const current = byID.get(item.card.id);
        if (current) {
            queue[index] = current;
        } else {
            item.sessionCard.status = "skipped";
            item.repeatDue = undefined;
        }
    });
};

export const flashcardV2QueueBreakdown = (queue: readonly (IQueueCard & {reviewState: {state: string}})[],
    initialNewCardIDs?: ReadonlySet<string>, currentIndex = -1, reinforcement = false) => {
    const progress = {total: queue.length, completed: 0, remaining: 0, skipped: 0, new: 0, learning: 0, review: 0, relearning: 0,
        newCards: {position: 0, total: 0}, oldCards: {position: 0, total: 0}};
    for (const [index, item] of queue.entries()) {
        if (item.sessionCard.status === "skipped" || item.card.generationStatus !== "active" || item.card.editLater) {
            progress.skipped++;
            continue;
        }
        const state = item.reviewState.state;
        const newCard = initialNewCardIDs?.has(item.card.id) ?? (state === "new");
        const counts = newCard ? progress.newCards : progress.oldCards;
        const completed = item.sessionCard.status === "reviewed" && !item.repeatDue;
        counts.total++;
        if (reinforcement ? completed :
            (item.sessionCard.status === "reviewed" || item.sessionCard.status === "shown" || index === currentIndex)) {
            counts.position++;
        }
        if (completed) {
            progress.completed++;
        } else {
            progress.remaining++;
            if (state === "new" || state === "learning" || state === "review" || state === "relearning") {
                progress[state]++;
            }
        }
    }
    return progress;
};
