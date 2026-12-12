import {Constants} from "../constants";
import {AdaptiveDialog as Dialog} from "../dialog/adaptiveDialog";
import {forceQuit, isHostQuitStarted} from "../dialog/processSystem";
import {isBrowser, isKernelInContainer, isMobile} from "./functions";
import {isInIOS, isInMobileApp} from "../protyle/util/compatibility";
import {checkKernelConnection} from "./kernelConnection";

export const kernelError = async (isObsolete = () => false) => {
    if (isHostQuitStarted() || document.querySelector("#errorLog") || isObsolete()) {
        return;
    }
    if (!isBrowser() && !isInMobileApp() && await checkKernelConnection()) {
        return;
    }
    if (isHostQuitStarted() || document.querySelector("#errorLog") || isObsolete()) {
        return;
    }
    let title: string;
    let content: string;
    if (isInIOS()) {
        title = `${window.siyuan.languages.pleaseWait} <small>v${Constants.SIYUAN_VERSION}</small>`;
        content = `<div class="b3-dialog__content">
    <div>${window.siyuan.languages.reconnectPrompt}</div>
</div>
<div class="b3-dialog__action">
    <button class="b3-button">${window.siyuan.languages.retry}</button>
</div>`;
    } else if (isInMobileApp()) {
        title = `${window.siyuan.languages.mobileKernelReconnecting} <small>v${Constants.SIYUAN_VERSION}</small>`;
        content = `<div class="b3-dialog__content">
    <div>${window.siyuan.languages.mobileKernelReconnectPrompt}</div>
</div>
<div class="b3-dialog__action">
    <button class="b3-button">${window.siyuan.languages.safeQuit}</button>
</div>`;
    } else {
        title = `${window.siyuan.languages.kernelFault0} <small>v${Constants.SIYUAN_VERSION}</small>`;
        content = `<div class="b3-dialog__content">
    <div>${window.siyuan.languages.kernelFault1}</div>
    <div class="fn__hr"></div>
    <div><strong>${window.siyuan.languages.kernelFault3}</strong></div>
    <div class="fn__hr"></div>
    <ol class="fn__list">
    ${(isKernelInContainer()
        ? [
            [window.siyuan.languages.kernelFault4, window.siyuan.languages.kernelFault5],
            [window.siyuan.languages.kernelFault6, window.siyuan.languages.kernelFault7],
        ]
        : [
            [window.siyuan.languages.kernelFault6, window.siyuan.languages.kernelFault8],
            [window.siyuan.languages.kernelFault9, window.siyuan.languages.kernelFault10],
        ]
    ).map(([tipTitle, tipDesc]) => `<li><strong>${tipTitle}</strong><div class="fn__hr"></div><div>${tipDesc}</div><div class="fn__hr"></div></li>`).join("")}
    </ol>
    <div class="ft__on-surface">${window.siyuan.languages.kernelFault2}</div>
</div>
${isBrowser() && !isInMobileApp() ? "" : `<div class="b3-dialog__action">
    <button class="b3-button">${window.siyuan.languages.safeQuit}</button>
</div>`}`;
    }
    const dialog = new Dialog({
        disableClose: true,
        titleIcon: isInMobileApp() ? "iconRefresh" : "iconTriangleAlert",
        title: title,
        width: isMobile() ? "92vw" : "560px",
        content,
    });
    dialog.element.id = "errorLog";
    dialog.element.setAttribute("data-key", Constants.DIALOG_KERNELFAULT);
    const btnsElement = dialog.element.querySelectorAll(".b3-button");
    if (isInIOS()) {
        btnsElement[0].addEventListener("click", () => {
            dialog.destroy();
            window.webkit.messageHandlers.startKernelFast.postMessage("startKernelFast");
        });
    } else {
        const btn = btnsElement[0];
        if (btn) {
            btn.addEventListener("click", () => {
                dialog.destroy();
                forceQuit();
            });
        }
    }
};
