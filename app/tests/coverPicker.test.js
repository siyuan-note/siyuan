const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const runCases = async (sources, css, mobile, manifest, languages, image, mobileRuntimeSource) => {
    const assert = require("node:assert/strict");
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    document.body.replaceChildren();
    const style = document.createElement("style");
    style.textContent = css + "body {margin:0;} .b3-dialog__container {transition:none;}";
    document.head.replaceChildren(style);
    const menu = {element: document.createElement("div"), remove() {}};
    window.siyuan = {languages, dialogs: [], storage: {}, zIndex: 0, menus: {menu},
        config: {readonly: false, appearance: {lockScreenWallpaper: false}}};
    const calls = [];
    const messages = [];
    const chosen = [];
    let readCover;
    const imageBlob = await (await fetch(image)).blob();
    window.fetch = async url => {
        if (url === "/appearance/covers/manifest.json") {
            return {ok: true, json: async () => manifest};
        }
        calls.push(url);
        await new Promise(resolve => { readCover = resolve; });
        return {ok: true, blob: async () => imageBlob};
    };
    const stubs = {
        "block/panelOwnership": {getDialogBlockPanel() {}, destroyDialogBlockPanels() {}},
        "util/functions": {isMobile: () => mobile, getRandom: (_min, max) => max},
        "util/genID": {genUUID: () => "cover-picker"},
        "util/zIndex": {isAbove: () => false},
        "dialog/moveResize": {moveResize() {}},
        "protyle/ui/hideElements": {hideElements() {}},
        "constants": {Constants: {TIMEOUT_OPENDIALOG: 0, TIMEOUT_DBLCLICK: 0}},
        "dialog/message": {showMessage: text => messages.push(text)},
        "config/tabs/appearanceRuntime": {appearanceConfigApi: {patch: async (key, value) => {
            calls.push(`patch:${key}:${value}`);
            window.siyuan.config.appearance[key] = value;
        }}},
        "util/fetch": {fetchSyncPost: async (url, form) => {
            calls.push(url);
            if (form) {
                const file = form.get("file");
                assert.equal(file.name, manifest[0].file);
                assert.equal(file.type, "image/webp");
                assert.equal(file.size, imageBlob.size);
            }
            return {code: 0};
        }},
    };
    const cache = {};
    const load = name => {
        if (stubs[name]) {
            return stubs[name];
        }
        if (sources[name + "/index"]) {
            return load(name + "/index");
        }
        if (!sources[name]) {
            return {};
        }
        if (!cache[name]) {
            cache[name] = {};
            const resolve = dependency => load(require("node:path").posix.normalize(
                require("node:path").posix.dirname(name) + "/" + dependency));
            new Function("require", "exports", sources[name])(resolve, cache[name]);
        }
        return cache[name];
    };
    stubs["dialog/adaptiveDialog"] = new Function("Dialog", "mobile", "return " + mobileRuntimeSource)(load("dialog").Dialog, mobile);
    const {Background} = load("protyle/header/Background");
    const owner = document.createElement("div");
    const protyle = {element: owner, block: {rootID: "cover-document"}, disabled: false};
    const background = new Background(protyle);
    background.uploadBuiltInCover = (_protyle, name) => chosen.push(name);
    owner.append(background.element);
    document.body.append(owner);
    background.element.classList.add("protyle-background--enable", "protyle-background--mobileshow");
    background.element.querySelector('[data-type="position"]').classList.remove("fn__none");
    const toolbar = background.element.querySelector(".protyle-icons");
    const randomButton = toolbar.querySelector('[data-type="random-cover"]');
    const galleryButton = toolbar.querySelector('[data-type="show-random"]');
    assert.equal(randomButton.getAttribute("aria-label"), languages.random);
    assert.equal(randomButton.querySelector("use").getAttribute("xlink:href"), "#iconDices");
    assert.equal(galleryButton.querySelector("use").getAttribute("xlink:href"), "#iconGallery");
    for (const fontSize of [16, 24]) {
        owner.style.fontSize = `${fontSize}px`;
        await settle();
        const rect = toolbar.getBoundingClientRect();
        assert.ok(rect.left >= 0 && rect.right <= innerWidth, "all cover actions fit the viewport");
        const controls = Array.from(toolbar.children, element => element.getBoundingClientRect());
        for (let index = 0; index < controls.length; index++) {
            assert.ok(controls[index].width > 0 && controls[index].height > 0, "cover actions remain visible");
            if (index > 0) {
                assert.ok(controls[index].left >= controls[index - 1].right - 1, "cover actions do not overlap");
            }
        }
    }
    randomButton.click();
    await settle();
    assert.deepEqual(chosen, [manifest.at(-1).file], "the toolbar draws from the complete built-in list");
    protyle.disabled = true;
    randomButton.click();
    await settle();
    assert.equal(chosen.length, 1, "read-only document headers cannot randomize covers");
    protyle.disabled = false;
    chosen.length = 0;
    owner.hidden = true;
    background.element.querySelector('[data-type="show-random"]').click();
    await settle();
    await new Promise(resolve => setTimeout(resolve, 350));
    const dialog = window.siyuan.dialogs[0];
    assert.ok(dialog, "the built-in cover action opens the production dialog");
    const body = dialog.element.querySelector(".b3-dialog__body");
    const tabs = body.querySelector(".b3-cover__tabs");
    const list = body.querySelector(".b3-cover__cards");
    const loadImages = async () => {
        // 使用实际封面的固有尺寸，检查图片加载后的卡片布局。
        await Promise.all(Array.from(list.querySelectorAll("img"), async element => {
            element.loading = "eager";
            element.src = image;
            await element.decode();
        }));
        await settle();
    };
    const checkGaps = () => {
        const rects = Array.from(list.children, element => element.getBoundingClientRect());
        const columns = rects.findIndex(rect => rect.top > rects[0].top + 1);
        assert.ok(columns > 0, "the cover list has multiple rows");
        const gap = parseFloat(getComputedStyle(list).rowGap);
        assert.ok(gap > 0);
        for (let index = columns; index < rects.length; index++) {
            const actual = rects[index].top - rects[index - columns].bottom;
            assert.ok(Math.abs(actual - gap) < 1, `row ${index}: expected ${gap}px gap, got ${actual}px`);
        }
        assert.ok(list.clientHeight > 100, `the picture region remains usable: ${JSON.stringify({mobile, viewport: innerHeight,
            list: list.clientHeight, body: body.clientHeight, cover: body.firstElementChild.clientHeight,
            tabs: tabs.clientHeight, tabsMax: getComputedStyle(tabs).maxHeight, dialog: dialog.element.getBoundingClientRect().toJSON()})}`);
        assert.ok(tabs.clientHeight >= tabs.firstElementChild.offsetHeight,
            "the category region keeps at least one complete touch target visible");
        assert.ok(body.scrollHeight <= body.clientHeight + 1, "the dialog body does not scroll with the picture list");
    };
    assert.equal(list.children.length, manifest.length);
    await loadImages();
    checkGaps();
    if (tabs.scrollHeight > tabs.clientHeight) {
        tabs.scrollTop = tabs.scrollHeight;
        await settle();
        assert.ok(tabs.lastElementChild.getBoundingClientRect().bottom <= tabs.getBoundingClientRect().bottom + 1,
            "the last category remains reachable while the picture region stays visible");
        tabs.scrollTop = 0;
    }
    const tabsTop = tabs.getBoundingClientRect().top;
    list.scrollTop = list.scrollHeight;
    await settle();
    assert.ok(list.scrollTop > 0);
    assert.equal(tabs.getBoundingClientRect().top, tabsTop, "category navigation stays in place while browsing");
    assert.equal(body.scrollTop, 0);
    assert.ok(list.lastElementChild.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom + 1,
        "the last row is reachable");

    const category = tabs.children[1];
    category.dispatchEvent(new KeyboardEvent("keydown", {key: " ", bubbles: true, cancelable: true}));
    await loadImages();
    assert.equal(body.querySelector(".b3-cover__tabs"), tabs);
    assert.equal(body.querySelector(".b3-cover__cards"), list);
    assert.equal(list.scrollTop, 0);
    assert.equal(list.children.length, manifest.filter(cover => cover.category === category.dataset.category).length);
    assert.ok(category.classList.contains("b3-chip--current"));
    checkGaps();
    tabs.firstElementChild.click();
    await loadImages();
    assert.equal(list.children.length, manifest.length);
    checkGaps();
    const firstCard = list.firstElementChild;
    firstCard.focus();
    firstCard.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}));
    firstCard.click();
    assert.deepEqual(chosen, [manifest[0].file], "keyboard selection runs the document callback only once");
    await settle();
    assert.equal(window.siyuan.dialogs.length, 0);

    const wallpaper = load("config/tabs/lockScreenWallpaper");
    const root = document.createElement("div");
    root.className = mobile ? "config config--mobile" : "config";
    root.innerHTML = wallpaper.genLockScreenWallpaperHtml();
    document.body.append(root);
    wallpaper.mountLockScreenWallpaper(root);
    const builtIn = root.querySelector("[data-wallpaper-built-in]");
    builtIn.click();
    builtIn.click();
    await settle();
    assert.equal(window.siyuan.dialogs.length, 1, "the setting shares one picker on repeated clicks");
    let picker = window.siyuan.dialogs[0];
    assert.equal(picker.element.querySelectorAll(".b3-cover__card").length, manifest.length);
    picker.element.querySelector(".b3-dialog__scrim").click();
    await settle();
    assert.deepEqual(calls, [], "closing the picker does not change the wallpaper");
    builtIn.click();
    await settle();
    picker = window.siyuan.dialogs[0];
    picker.element.querySelector(".b3-cover__card img").click();
    await settle();
    assert.equal(window.siyuan.dialogs.length, 0);
    assert.ok(builtIn.disabled, "selection is disabled while the file is being saved");
    root.querySelector("[data-wallpaper-reset]").click();
    readCover();
    await settle();
    assert.deepEqual(calls, [`/appearance/covers/${manifest[0].file}`,
        "/api/system/uploadLockScreenWallpaper", "patch:lockScreenWallpaper:true"]);
    assert.equal(window.siyuan.config.appearance.lockScreenWallpaper, true);
    assert.match(root.querySelector("[data-wallpaper-preview]").src, /\/api\/system\/getLockScreenWallpaper\?v=/);
    assert.equal(builtIn.disabled, false);
    assert.deepEqual(messages, []);
    root.querySelector("[data-wallpaper-reset]").click();
    await settle();
    assert.deepEqual(calls.slice(-2), ["patch:lockScreenWallpaper:false", "/api/system/removeLockScreenWallpaper"]);

    // 每次重新加载共享选择器，避免成功缓存掩盖失败和取消路径。
    const freshPicker = () => {
        delete cache["protyle/header/coverData"];
        delete cache["protyle/header/coverPicker"];
        return load("protyle/header/coverPicker").openCoverPicker;
    };
    window.fetch = async () => { throw new Error("offline"); };
    let fallbackCount = 0;
    let fallbackDialog;
    freshPicker()({select: () => assert.fail("unavailable covers cannot be selected"), fallback: d => {
        fallbackCount++;
        fallbackDialog = d;
    }});
    await settle();
    assert.equal(fallbackCount, 1, "document covers retain their pattern fallback");
    fallbackDialog.destroy();
    await settle();
    freshPicker()({select: () => assert.fail("unavailable covers cannot be selected")});
    await settle();
    assert.deepEqual(messages, [languages._kernel[258]], "wallpaper selection reports unavailable images");
    assert.equal(window.siyuan.dialogs.length, 0);
    window.fetch = async () => ({ok: true, json: async () => []});
    freshPicker()({select: () => assert.fail("an empty gallery cannot be selected")});
    await settle();
    assert.equal(messages.length, 2, "an empty gallery is handled as unavailable");
    let finishManifest;
    window.fetch = () => new Promise(resolve => { finishManifest = resolve; });
    const pending = freshPicker()({select: () => assert.fail("a cancelled picker cannot select"),
        fallback: () => assert.fail("a cancelled picker cannot show fallback")});
    pending.destroy();
    finishManifest({ok: false});
    await settle();
    assert.equal(window.siyuan.dialogs.length, 0);
};

const runElectron = async () => {
    const {app, BrowserWindow} = require("electron");
    app.setPath("userData", process.argv[2]);
    app.commandLine.appendSwitch("disable-gpu");
    await app.whenReady();
    const win = new BrowserWindow({show: false, webPreferences: {
        nodeIntegration: true, contextIsolation: false, backgroundThrottling: false, offscreen: true,
    }});
    let exitCode = 0;
    try {
        const ts = require("../src/testSupport/typescript.mts");
        const preprocess = require("ifdef-loader/preprocessor").parse;
        const sass = require("sass");
        const root = path.join(__dirname, "..");
        const manifest = JSON.parse(fs.readFileSync(path.join(root, "appearance/covers/manifest.json"), "utf8"));
        const languages = JSON.parse(fs.readFileSync(path.join(root, "appearance/langs/zh-CN.json"), "utf8"));
        const image = "data:image/webp;base64," + fs.readFileSync(path.join(root, "appearance/covers", manifest[0].file)).toString("base64");
        for (const mobile of [false, true]) {
            const sources = {};
            for (const name of ["protyle/header/Background", "protyle/header/coverData", "protyle/header/coverPicker",
                "protyle/header/openDocTagMenu",
                "menus/overlayOwnership", "dialog/index", "config/tabs/lockScreenWallpaper", "util/contractFormData", "util/escape"]) {
                const source = preprocess(fs.readFileSync(path.join(root, "src", name + ".ts"), "utf8"),
                    {MOBILE: mobile, BROWSER: false}, false, true);
                sources[name] = ts.transpileModule(source, {
                    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
                }).outputText;
            }
            const theme = fs.readFileSync(path.join(root, `appearance/themes/${mobile ? "midnight" : "daylight"}/theme.css`), "utf8");
            const css = theme + sass.compile(path.join(root, `src/assets/scss/${mobile ? "mobile" : "base"}.scss`), {
                logger: sass.Logger.silent,
            }).css;
            for (const [width, height] of mobile ? [[390, 700], [320, 568]] : [[1280, 800], [894, 529]]) {
                win.setContentSize(width, height);
                await win.loadURL("data:text/html,<html><body></body></html>");
                await win.webContents.executeJavaScript(`(${runCases.toString()})(${JSON.stringify(sources)},
                    ${JSON.stringify(css)}, ${mobile}, ${JSON.stringify(manifest)}, ${JSON.stringify(languages)}, ${JSON.stringify(image)},
                    ${JSON.stringify(require("./fixtures/dialogRuntime.cjs").dialogRuntimeSource())})`);
            }
        }
        console.log("Cover picker layout cases passed");
    } catch (error) {
        console.error(error);
        exitCode = 1;
    } finally {
        win.destroy();
        app.exit(exitCode);
    }
};

if (process.versions.electron && process.type === "browser") {
    runElectron().catch(error => {
        console.error(error);
        require("electron").app.exit(1);
    });
} else {
    require("node:test").it("shares built-in covers between document headers and wallpapers on desktop and mobile", {
        skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
        timeout: 60000,
    }, async () => {
        const profile = fs.mkdtempSync(path.join(os.tmpdir(), "siyuan-cover-picker-"));
        const env = {...process.env};
        delete env.ELECTRON_RUN_AS_NODE;
        try {
            const {stdout} = await require("node:util").promisify(require("node:child_process").execFile)(
                require("electron"), [__filename, profile], {env, windowsHide: true, timeout: 55000});
            assert.match(stdout, /Cover picker layout cases passed/);
        } finally {
            assert.equal(path.dirname(path.resolve(profile)), path.resolve(os.tmpdir()));
            assert.ok(path.basename(profile).startsWith("siyuan-cover-picker-"));
            fs.rmSync(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
        }
    });
}
