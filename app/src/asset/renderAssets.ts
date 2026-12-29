import {Constants} from "../constants";
/// #if !MOBILE
import {getAllModels} from "../layout/getAll";
/// #endif
import {getAssetExtension} from "../util/pathName";
import dayjs from "dayjs";
import {escapeAttr, escapeHtml, escapeHtmlTextAndAttr} from "../util/escape";
import {getHTMLAssetIFrameSrc, isHTMLFilePath} from "./html";
import {isBrowserRenderableImagePath} from "../util/imageURL";
import {getAssetsPreviewPath} from "./previewPath";

export const renderAssetsPreview = (pathString: string, dataPath?: string) => {
    if (!pathString) {
        return "";
    }
    const type = getAssetExtension(pathString).toLowerCase();
    const previewPath = escapeAttr(getAssetsPreviewPath(pathString, dataPath));
    if (Constants.SIYUAN_ASSETS_IMAGE.includes(type)) {
        return `<img style="max-height: 100%" src="${previewPath}">`;
    } else if (Constants.SIYUAN_ASSETS_AUDIO.includes(type)) {
        return `<audio style="max-width: 100%" controls="controls" src="${previewPath}"></audio>`;
    } else if (Constants.SIYUAN_ASSETS_VIDEO.includes(type)) {
        return `<video style="max-width: 100%" controls="controls" src="${previewPath}"></video>`;
    } else {
        return escapeHtml(pathString);
    }
};

export const pdfResize = () => {
    /// #if !MOBILE
    getAllModels().asset.forEach(item => {
        const pdfInstance = item.pdfObject;
        if (!pdfInstance) {
            return;
        }
        const {pdfDocument, pdfViewer} = pdfInstance;
        if (!pdfDocument) {
            return;
        }
        // https://github.com/siyuan-note/siyuan/issues/8097
        const pdfViewerElement = item.element.querySelector("#viewerContainer");
        if (pdfViewerElement.clientHeight === 0) {
            return;
        }
        if (pdfViewerElement) {
            // https://github.com/siyuan-note/siyuan/issues/6890
            const scrollTop = pdfViewerElement.getAttribute("data-scrolltop");
            if (scrollTop) {
                pdfViewerElement.scrollTo(0, parseInt(scrollTop));
                pdfViewerElement.removeAttribute("data-scrolltop");
            }
        }
        const currentScaleValue = pdfViewer.currentScaleValue;
        if (
            currentScaleValue === "auto" ||
            currentScaleValue === "page-fit" ||
            currentScaleValue === "page-width"
        ) {
            // Note: the scale is constant for 'page-actual'.
            pdfViewer.currentScaleValue = currentScaleValue;
        }
        pdfViewer.update();
    });
    /// #endif
};

export const getUploadImgMaxWidth = (percent: number) =>
    percent > 0 && percent <= 100 ? `calc(${percent}% - 8px)` : "";

// 单元格保存时会过滤音视频块，使用普通附件链接保留资源。
export const getAssetInsertType = (type: string, protyle: IProtyle, block: HTMLElement | false) => {
    if (!Constants.SIYUAN_ASSETS_AUDIO.includes(type) && !Constants.SIYUAN_ASSETS_VIDEO.includes(type)) {
        return type;
    }
    const cellEditor = protyle.lite && protyle.element.matches(".table__cell-editor, .av__richtext-host");
    return cellEditor || (block && block.classList.contains("table")) ? "" : type;
};

export const genAssetHTML = (type: string, pathString: string, imgName: string, linkName: string, htmlAsIframe = false,
                             uploadImgMaxWidthPercent = 0) => {
    let html = "";
    if (htmlAsIframe && isHTMLFilePath(linkName)) {
        const iframeSrc = escapeAttr(getHTMLAssetIFrameSrc(pathString));
        html = `<div data-node-id="${Lute.NewNodeID()}" data-type="NodeIFrame" class="iframe" updated="${dayjs().format("YYYYMMDDHHmmss")}"><div class="iframe-content">${Constants.ZWSP}<iframe sandbox="allow-scripts" src="${iframeSrc}" border="0" frameborder="no" framespacing="0" allowfullscreen="true"></iframe><span class="protyle-action__drag" contenteditable="false"></span></div><div class="protyle-attr" contenteditable="false">${Constants.ZWSP}</div></div>`;
    } else if (Constants.SIYUAN_ASSETS_AUDIO.includes(type)) {
        html = `<div data-node-id="${Lute.NewNodeID()}" data-type="NodeAudio" class="iframe" updated="${dayjs().format("YYYYMMDDHHmmss")}"><div class="iframe-content"><audio controls="controls" src="${escapeHtmlTextAndAttr(pathString)}"></audio>${Constants.ZWSP}</div><div class="protyle-attr" contenteditable="false">${Constants.ZWSP}</div></div>`;
    } else if (Constants.SIYUAN_ASSETS_IMAGE.includes(type) && isBrowserRenderableImagePath(pathString)) {
        let netHTML = "";
        if (!pathString.startsWith("assets/")) {
            netHTML = '<span class="img__net"><svg><use xlink:href="#iconGlobe"></use></svg></span>';
        }
        const maxWidth = getUploadImgMaxWidth(uploadImgMaxWidthPercent);
        // 保留末尾分号，避免 Lute 回读时将容器样式同时应用到图片上。
        const style = maxWidth ? ` style="max-width: ${maxWidth};"` : "";
        html = `<span contenteditable="false" data-type="img" class="img"><span> </span><span${style}><span class="protyle-action protyle-icons"><span class="protyle-icon protyle-icon--only"><svg><use xlink:href="#iconMore"></use></svg></span></span><img src="${escapeHtmlTextAndAttr(pathString)}" data-src="${escapeHtmlTextAndAttr(pathString)}" alt="${escapeHtmlTextAndAttr(imgName)}" /><span class="protyle-action__drag"></span>${netHTML}<span class="protyle-action__title"></span></span><span> </span></span>`;
    } else if (Constants.SIYUAN_ASSETS_VIDEO.includes(type)) {
        html = `<div data-node-id="${Lute.NewNodeID()}" data-type="NodeVideo" class="iframe" updated="${dayjs().format("YYYYMMDDHHmmss")}"><div class="iframe-content">${Constants.ZWSP}<video controls="controls" src="${escapeHtmlTextAndAttr(pathString)}"></video><span class="protyle-action__drag" contenteditable="false"></span></div><div class="protyle-attr" contenteditable="false">${Constants.ZWSP}</div></div>`;
    } else {
        html = `<span data-type="a" data-href="${escapeHtmlTextAndAttr(pathString)}">${escapeHtmlTextAndAttr(linkName)}</span>`;
    }
    return html;
};
