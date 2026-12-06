import type {IFlashcardReviewManagementContext} from "./flashcardV2";
import {genUUID} from "../util/genID";
/// #if !MOBILE
/// #if !BROWSER
import {ipcRenderer} from "electron";
import {Constants} from "../constants";
/// #endif
/// #endif

const channelName = "siyuan-flashcard-review-management";

export const onFlashcardReviewManagementChange = (sessionID: string, signal: AbortSignal, changed: () => void) => {
    const channel = new BroadcastChannel(`${channelName}:${sessionID}`);
    channel.onmessage = changed;
    signal.addEventListener("abort", () => channel.close(), {once: true});
};

export const notifyFlashcardReviewManagementChange = (sessionID: string) => {
    const channel = new BroadcastChannel(`${channelName}:${sessionID}`);
    channel.postMessage("changed");
    channel.close();
};

export const bindFlashcardManagementMainWindow = () => {
    const channel = new BroadcastChannel(channelName);
    channel.addEventListener("message", async ({data}) => {
        if (!data?.requestID || !data.context?.sessionID) { return; }
        try {
            const {openFlashcardReviewManagementTab} = await import("./flashcardV2");
            if (await openFlashcardReviewManagementTab(data.context)) {
                /// #if !MOBILE
                /// #if !BROWSER
                ipcRenderer.send(Constants.SIYUAN_CMD, "focus");
                /// #endif
                /// #endif
                channel.postMessage({opened: data.requestID});
            }
        } catch (error) {
            console.error(error);
        }
    });
    window.addEventListener("unload", () => channel.close(), {once: true});
};

export const openFlashcardManagementInMainWindow = (context: IFlashcardReviewManagementContext) =>
    new Promise<boolean>((resolve) => {
        const channel = new BroadcastChannel(channelName);
        const requestID = genUUID();
        const close = (opened: boolean) => {
            clearTimeout(timer);
            channel.close();
            resolve(opened);
        };
        const timer = window.setTimeout(() => close(false), 2000);
        channel.onmessage = ({data}) => {
            if (data?.opened === requestID) { close(true); }
        };
        channel.postMessage({requestID, context});
    });
