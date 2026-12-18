import {showMessage} from "../dialog/message";
import {saveExportFile} from "../protyle/util/compatibility";
import {fetchSyncPost} from "./fetch";
import {withFetchTimeout} from "./fetchTimeout";
import {getHostCapabilities} from "./hostCapabilities";

export const exportSystemLog = async (button: HTMLButtonElement, dialog?: HTMLElement) => {
    if (button.disabled || !getHostCapabilities().importExport) {
        return;
    }
    button.disabled = true;
    try {
        const result = await withFetchTimeout(
            signal => fetchSyncPost("/api/system/exportLog", {}, undefined, true, signal), undefined, 30000);
        if ((dialog && !dialog.isConnected) || result.code !== 0) {
            return;
        }
        if (result.data?.zip) {
            await saveExportFile(result.data.zip);
        } else {
            showMessage(window.siyuan.languages._kernel[290], 6000, "error");
        }
    } catch (error) {
        console.warn(error);
        if (!dialog || dialog.isConnected) {
            showMessage(window.siyuan.languages._kernel[290], 6000, "error");
        }
    } finally {
        button.disabled = false;
    }
};
