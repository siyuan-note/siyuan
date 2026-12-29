import {Constants} from "../constants";
import {hideMessage, showMessage} from "../dialog/message";

let pending = 0;
let timer: number;
let messageID: string;

// 启动时多个入口可能在等待同一批闪卡。只为耗时的用户操作显示一条提示，最后一个请求结束后收起。
export const withFlashcardLoading = <T>(request: Promise<T>): Promise<T> => {
    if (++pending === 1) {
        timer = window.setTimeout(() => {
            messageID = showMessage(window.siyuan.languages.flashcardLoading, -1);
        }, Constants.TIMEOUT_LOAD);
    }
    return request.finally(() => {
        if (--pending === 0) {
            window.clearTimeout(timer);
            if (messageID) {
                hideMessage(messageID);
                messageID = undefined;
            }
        }
    });
};
