import {escapeHtmlTextAndAttr} from "../../../util/escape";
import {removeCompressURL} from "../../../util/imageURL";

const imageTag = "siyuan-av-image";
const maxConcurrent = 3;
let supported: boolean;

// 虚拟滚动、分组和附件面板都会独立插入图片。在同一窗口共享队列，只为可见图片设置 src。
const registerAVImage = () => {
    if (typeof customElements === "undefined" || typeof IntersectionObserver === "undefined" ||
        typeof HTMLImageElement === "undefined" || !HTMLImageElement.prototype.decode) {
        return false;
    }
    if (customElements.get(imageTag)) {
        return true;
    }

    const pending = new Set<HTMLImageElement>();
    const active = new Map<HTMLImageElement, Promise<void>>();
    const drain = () => {
        for (const image of pending) {
            if (active.size >= maxConcurrent) {
                return;
            }
            pending.delete(image);
            if (!image.isConnected) {
                continue;
            }
            observer.unobserve(image);
            image.src = image.dataset.avSrc;
            const decoding = image.decode();
            active.set(image, decoding);
            const finish = () => {
                // 同一节点重新挂载后，旧请求的回调不能释放新请求的名额。
                if (active.get(image) !== decoding) {
                    return;
                }
                active.delete(image);
                drain();
            };
            decoding.then(finish, finish);
        }
    };
    const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
            const image = entry.target as HTMLImageElement;
            if (entry.isIntersecting && image.isConnected && !image.hasAttribute("src")) {
                pending.add(image);
            } else {
                pending.delete(image);
            }
        }
        drain();
    });

    try {
        customElements.define(imageTag, class extends HTMLImageElement {
            connectedCallback() {
                if (this.dataset.avSrc && !this.hasAttribute("src")) {
                    observer.observe(this);
                }
            }

            disconnectedCallback() {
                observer.unobserve(this);
                pending.delete(this);
                // 清除 src 后 decode 可能一直不结束。先释放名额，等本批节点移除完再调度。
                if (active.delete(this)) {
                    this.removeAttribute("src");
                    queueMicrotask(drain);
                }
            }
        }, {extends: "img"});
        return true;
    } catch {
        // 不支持扩展原生 img 的 WebView 继续使用浏览器懒加载。
        return false;
    }
};

export const getAVImageAttributes = (src: string) => {
    supported ??= registerAVImage();
    const url = escapeHtmlTextAndAttr(src);
    return supported ? `is="${imageTag}" data-av-src="${url}"` : `loading="lazy" src="${url}"`;
};

// 图片排队时可能还没有 src，预览和复制仍然使用原始资源地址。
export const getAVImageOriginal = (image: Element) =>
    removeCompressURL(image.getAttribute("data-url") ?? image.getAttribute("data-av-src") ?? image.getAttribute("src"));
