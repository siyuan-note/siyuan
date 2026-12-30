import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../../../testSupport/loadModule";
import * as escape from "../../../util/escape";
import * as imageURL from "../../../util/imageURL";

const setup = (supported = true) => {
    class Image {
        isConnected = true;
        dataset = {avSrc: "assets/image.png?style=thumb"};
        src = "";
        resolve: () => void;
        reject: () => void;
        result = new Promise<void>((resolve, reject) => {
            this.resolve = resolve;
            this.reject = reject;
        });
        hasAttribute() {return !!this.src;}
        removeAttribute() {
            this.src = "";
            this.reject();
        }
        decode() {return this.result;}
    }
    type Picture = Image & {connectedCallback: () => void, disconnectedCallback: () => void};
    let Picture: new() => Picture;
    const observed = new Set<Image>();
    let intersect: (entries: {target: Image, isIntersecting: boolean}[]) => void;
    const api = loadModule<typeof import("./imageLoading")>("src/protyle/render/av/imageLoading.ts", {
        require: (id: string) => id.endsWith("/escape") ? escape : imageURL,
        HTMLImageElement: Image,
        customElements: {
            get: (): undefined => undefined,
            define: (_tag: string, ctor: typeof Picture) => {
                if (!supported) {
                    throw new Error("Unsupported built-in");
                }
                Picture = ctor;
            },
        },
        IntersectionObserver: class {
            constructor(callback: typeof intersect) {intersect = callback;}
            observe(image: Image) {observed.add(image);}
            unobserve(image: Image) {observed.delete(image);}
        },
    });
    const attributes = api.getAVImageAttributes('assets/a.png?box=x&style=thumb"');
    return {attributes, observed, create: () => {
        const image = new Picture();
        image.connectedCallback();
        return image;
    }, visible: (images: Image[], value = true) => intersect(images.map(target => ({target, isIntersecting: value})))};
};

test("可见的数据库图片限量解码，移出视口、移除和解码失败均不阻塞队列", async () => {
    const {attributes, observed, visible, create} = setup();
    assert.match(attributes, /data-av-src="assets\/a.png\?box=x&amp;style=thumb&quot;"/);
    assert.doesNotMatch(attributes, /\ssrc=/);
    const images = Array.from({length: 8}, create);
    assert.equal(observed.size, 8);
    assert.equal(images.some(image => image.src), false);
    visible(images);
    assert.equal(images.filter(image => image.src).length, 3);
    visible([images[3]], false);
    images[4].isConnected = false;
    images[4].disconnectedCallback();
    images[0].reject();
    await Promise.resolve();
    assert.ok(images[5].src);
    images[1].isConnected = false;
    images[1].disconnectedCallback();
    await Promise.resolve();
    assert.ok(images[6].src);
    images[2].resolve();
    await Promise.resolve();
    assert.ok(images[7].src);
    assert.equal(images[3].src, "");
    assert.equal(images[4].src, "");
    visible([images[3]]);
    images[5].resolve();
    await Promise.resolve();
    assert.ok(images[3].src);
    assert.equal(observed.size, 0);
});

test("不支持扩展 img 的环境保留原生懒加载", () => {
    assert.equal(setup(false).attributes, 'loading="lazy" src="assets/a.png?box=x&amp;style=thumb&quot;"');
});
