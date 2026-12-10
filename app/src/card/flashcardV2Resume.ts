import {Constants} from "../constants";
import {setStorageVal} from "../protyle/util/compatibility";
import {fetchSyncPost} from "../util/fetch";
import {canLearnFlashcardV2Ahead, selectFlashcardV2LearnAhead, selectFlashcardV2Queue, selectFlashcardV2Reinforcement} from "./flashcardV2Queue";
import type {IFlashcardV2ReviewHistoryEntry, IFlashcardV2ReviewSessionOptions} from "./flashcardV2Session";

export interface IFlashcardV2ReviewResume {
    version: 1;
    sessionID: string;
    reviewSetID: string;
    name: string;
    options: IFlashcardV2ReviewSessionOptions;
    cardID?: string;
    learningAhead?: boolean;
    initialNewCardIDs: string[];
    deferredCardIDs: string[];
    ratings: [string, string][];
    reviewHistory?: IFlashcardV2ReviewHistoryEntry[];
}

const openSessions = new Set<string>();
let checkpointWrite = Promise.resolve();

export const readFlashcardV2ReviewResume = (): IFlashcardV2ReviewResume | undefined => {
    const value = window.siyuan.storage[Constants.LOCAL_FLASHCARD_RESUME] as IFlashcardV2ReviewResume | undefined;
    if (value?.version !== 1 || typeof value.sessionID !== "string" || !value.sessionID ||
        typeof value.reviewSetID !== "string" || typeof value.name !== "string" ||
        (value.options?.reviewMode !== "normal" && value.options?.reviewMode !== "reinforcement") ||
        !Array.isArray(value.initialNewCardIDs) || !Array.isArray(value.deferredCardIDs) || !Array.isArray(value.ratings) ||
        (value.reviewHistory !== undefined && !Array.isArray(value.reviewHistory))) { return; }
    return value;
};

export const availableFlashcardV2ReviewResume = () => {
    const current = readFlashcardV2ReviewResume();
    return current && openSessions.size === 0 ? current : undefined;
};

export const isFlashcardV2ReviewOpen = (sessionID: string) => openSessions.has(sessionID);

export const trackOpenFlashcardV2Review = (sessionID: string) => {
    openSessions.add(sessionID);
    return () => { openSessions.delete(sessionID); };
};

const writeCheckpoint = (value?: IFlashcardV2ReviewResume) => {
    const key = Constants.LOCAL_FLASHCARD_RESUME;
    if (value) {
        window.siyuan.storage[key] = value;
    } else {
        delete window.siyuan.storage[key];
    }
    checkpointWrite = checkpointWrite.then(async () => {
        if (window.siyuan.storage[key] === value) {
            if (value) {
                await setStorageVal(key, value);
            } else {
                await fetchSyncPost("/api/storage/removeLocalStorageVals", {keys: [key]});
            }
        }
    }).catch(error => console.error("Saving flashcard review progress failed", error));
};

export const saveFlashcardV2ReviewResume = (value: IFlashcardV2ReviewResume) => writeCheckpoint(value);

export const clearFlashcardV2ReviewResume = (sessionID: string) => {
    if (readFlashcardV2ReviewResume()?.sessionID === sessionID) {
        writeCheckpoint();
    }
};

export const selectFlashcardV2Resume = (queue: Parameters<typeof selectFlashcardV2LearnAhead>[0], now: number,
    resume: Pick<IFlashcardV2ReviewResume, "cardID" | "deferredCardIDs" | "learningAhead">, reinforcement = false) => {
    const selected = resume.cardID ? queue.findIndex(item => item.card.id === resume.cardID) : -1;
    if (selected >= 0 && (selectFlashcardV2Queue([queue[selected]], now).index >= 0 ||
        !reinforcement && resume.learningAhead && canLearnFlashcardV2Ahead(queue[selected], now))) {
        return {index: selected, nextDue: 0};
    }
    return reinforcement ? selectFlashcardV2Reinforcement(queue, resume.deferredCardIDs) :
        selectFlashcardV2Queue(queue, now, resume.deferredCardIDs);
};
