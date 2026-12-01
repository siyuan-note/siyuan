import {confirmDialog} from "../../../dialog/confirmDialog";
import {showMessage} from "../../../dialog/message";
import {escapeHtmlTextAndAttr} from "../../../util/escape";
import {fetchSyncPost} from "../../../util/fetch";
import {transaction} from "../../wysiwyg/transaction";
import {getAVBindingOperations} from "./binding";

export const submitAVBinding = async (protyle: IProtyle, avID: string, itemID: string, nextID: string,
                                      blockID: string, previous: IAVCellValue, valid = () => true) => {
    const context: Record<string, string> = {protyleID: protyle.id, globalBinding: "1", globalAttributeBox: protyle.notebookId};
    try {
        if (previous.isDetached || !previous.block?.id) {
            const response = await fetchSyncPost("/api/attr/getGlobalAttributeBindingConflicts", {avID, itemID, nextID, blockID, box: protyle.notebookId});
            if (response.code !== 0) throw new Error(response.msg);
            const lang = window.siyuan.languages;
            for (const conflict of response.data) {
                if (!valid()) return false;
                const choice = await new Promise<string>(resolve => confirmDialog({
                    title: lang.globalAttributes, text: escapeHtmlTextAndAttr(lang.globalBindingConflict.replace("${name}", () => conflict.name)) +
                        "<br>" + escapeHtmlTextAndAttr(lang.globalKeepBlock + " · " + conflict.blockValue) +
                        "<br>" + escapeHtmlTextAndAttr(lang.globalKeepRow + " · " + conflict.rowValue),
                    confirmLabel: lang.globalKeepBlock, confirm: () => resolve("block"),
                    extraAction: {label: lang.globalKeepRow, callback: () => resolve("row")}, cancel: () => resolve(""),
                }));
                if (!choice) return false;
                context[conflict.token] = choice;
            }
        }
        if (!valid()) return false;
        const ops = getAVBindingOperations(avID, itemID, nextID, blockID, previous, context);
        await transaction(protyle, ops.doOperations, ops.undoOperations, {awaitResponse: true});
        return true;
    } catch (error) {
        showMessage(escapeHtmlTextAndAttr(String(error)));
        return false;
    }
};
