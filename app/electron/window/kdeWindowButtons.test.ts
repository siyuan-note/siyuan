import {test} from "node:test";
import {getKdeWindowButtonLayout, getKwinrcPaths, isKdeSession, parseWindowButtonLayout, readKdeGroup} from "./kdeWindowButtons";
const assert = require("node:assert/strict");

const KDE_ENV = {XDG_CURRENT_DESKTOP: "KDE", XDG_CONFIG_HOME: "/home/user/.config", XDG_CONFIG_DIRS: "/etc/xdg"};

const readFrom = (files: Record<string, string>) => (file: string) => {
    if (!(file in files)) {
        throw new Error("ENOENT");
    }
    return files[file];
};

test("KDE sessions are detected from the desktop environment variables", () => {
    assert.equal(isKdeSession({XDG_CURRENT_DESKTOP: "KDE"}), true);
    assert.equal(isKdeSession({XDG_CURRENT_DESKTOP: "ubuntu:KDE"}), true);
    assert.equal(isKdeSession({KDE_FULL_SESSION: "true"}), true);
    assert.equal(isKdeSession({XDG_CURRENT_DESKTOP: "GNOME"}), false);
    assert.equal(isKdeSession({}), false);
});

test("kwinrc is read from system directories first and the user directory last", () => {
    assert.deepEqual(getKwinrcPaths({XDG_CONFIG_DIRS: "/a:/b", XDG_CONFIG_HOME: "/home/user/conf"}, "/home/user"),
        ["/b/kwinrc", "/a/kwinrc", "/home/user/conf/kwinrc"]);
    assert.deepEqual(getKwinrcPaths({XDG_CONFIG_HOME: "relative"}, "/home/user"),
        ["/etc/xdg/kwinrc", "/home/user/.config/kwinrc"]);
});

test("only the decoration group is parsed and later files override earlier ones", () => {
    const values = readKdeGroup([
        "[org.kde.kdecoration2]\nButtonsOnLeft=M\nButtonsOnRight=IAX\n",
        "[Other]\nButtonsOnLeft=X\n\n[org.kde.kdecoration2]\n# comment\nButtonsOnLeft = XIA\nButtonsOnRight[en]=X\n",
    ], "org.kde.kdecoration2");
    assert.equal(values.get("ButtonsOnLeft"), "XIA");
    assert.equal(values.get("ButtonsOnRight"), "IAX");
});

test("immutable system keys and groups are not overridden by user files", () => {
    assert.equal(readKdeGroup(["[org.kde.kdecoration2]\nButtonsOnRight[$i]=IAX\n",
        "[org.kde.kdecoration2]\nButtonsOnRight=X\n"], "org.kde.kdecoration2").get("ButtonsOnRight"), "IAX");
    const locked = readKdeGroup(["[org.kde.kdecoration2][$i]\nButtonsOnLeft=X\n",
        "[org.kde.kdecoration2]\nButtonsOnLeft=\nButtonsOnRight=IA\n"], "org.kde.kdecoration2");
    assert.equal(locked.get("ButtonsOnLeft"), "X");
    assert.equal(locked.has("ButtonsOnRight"), false);
});

test("KDE button letters map to minimize, maximize and close in order", () => {
    assert.deepEqual(parseWindowButtonLayout("MS", "HIAX"), {left: [], right: ["minimize", "maximize", "close"]});
    assert.deepEqual(parseWindowButtonLayout("XIA", "ESMH"), {left: ["close", "minimize", "maximize"], right: []});
    assert.deepEqual(parseWindowButtonLayout("X", "_AI"), {left: ["close"], right: ["maximize", "minimize"]});
    // 同一按钮出现多次时只保留左侧第一次的位置。
    assert.deepEqual(parseWindowButtonLayout("XX", "IAX"), {left: ["close"], right: ["minimize", "maximize"]});
});

test("the layout falls back to KDE defaults and is only reported in KDE sessions on Linux", () => {
    assert.deepEqual(getKdeWindowButtonLayout(KDE_ENV, "linux", readFrom({})),
        {left: [], right: ["minimize", "maximize", "close"]});
    assert.deepEqual(getKdeWindowButtonLayout(KDE_ENV, "linux", readFrom({
        "/etc/xdg/kwinrc": "[org.kde.kdecoration2]\nButtonsOnRight=AX\n",
        "/home/user/.config/kwinrc": "[org.kde.kdecoration2]\nButtonsOnLeft=XIA\nButtonsOnRight=ESMH\n",
    })), {left: ["close", "minimize", "maximize"], right: []});
    assert.deepEqual(getKdeWindowButtonLayout(KDE_ENV, "linux", readFrom({
        "/etc/xdg/kwinrc": "[org.kde.kdecoration2]\nButtonsOnRight=AX\n",
    })), {left: [], right: ["maximize", "close"]});
    assert.equal(getKdeWindowButtonLayout({XDG_CURRENT_DESKTOP: "GNOME"}, "linux", readFrom({})), undefined);
    assert.equal(getKdeWindowButtonLayout(KDE_ENV, "win32", readFrom({})), undefined);
});
