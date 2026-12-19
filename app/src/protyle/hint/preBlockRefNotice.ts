import type {App} from "../../index";
import {hideMessage, showMessage} from "../../dialog/message";
import {registerPreRefPanel} from "./preBlockRef";

export const showPreRefConversion = (app: App, result: {notebook: string, id: string, converted: number, failed: number}) => {
    const {notebook, id, converted, failed} = result;
    const available = () => window.siyuan.notebooks?.some(n => n.id === notebook && !n.closed && (!n.encrypted || n.unlocked));
    if ((!failed && converted < 2) || !available()) return;
    const lang = window.siyuan.languages;
    const message = (failed ? lang.preRefPartial : lang.preRefConverted).replace("${x}", String(converted)).replace("${y}", String(failed));
    const notice = showMessage(message, 6000, failed ? "error" : "info");
    if (!notice) return;
    const unregister = registerPreRefPanel(notebook, () => hideMessage(notice));
    window.setTimeout(unregister, 6000);
    if (!converted) return;
    const content = document.querySelector(`.b3-snackbar[data-id="${notice}"] .b3-snackbar__content`);
    if (!content) return;
    const link = document.createElement("button");
    link.className = "b3-button";
    link.textContent = lang.preRefView;
    link.onclick = () => {
        hideMessage(notice);
        if (!available()) return;
        /// #if MOBILE
        const editor = window.siyuan.mobile.editor?.protyle;
        if (editor) {
            const {openMobileBacklinks}: typeof import("../../mobile/util/openBacklinks") = require("../../mobile/util/openBacklinks");
            void openMobileBacklinks(editor, id, notebook);
        }
        /// #else
        const {openBacklink}: typeof import("../../layout/dock/util") = require("../../layout/dock/util");
        void openBacklink({app, blockId: id, notebookId: notebook, rootId: id, reveal: true});
        /// #endif
    };
    content.append(" ", link);
};
