// 读取 KDE Plasma（KWin）的标题栏按钮布局，让无边框窗口的自绘按钮与系统窗口保持相同的位置和顺序。
// KWin 把布局保存在 kwinrc 的 [org.kde.kdecoration2] 组：ButtonsOnLeft / ButtonsOnRight 中每个字母代表一个按钮，
// 例如 I 为最小化、A 为最大化、X 为关闭；思源只绘制这三种按钮，其余字母（菜单、帮助、置顶等）忽略。
import * as fs from "fs";
import * as os from "os";
import {posix as path} from "node:path";

type WindowButton = "minimize" | "maximize" | "close";
type WindowButtonLayout = {left: WindowButton[]; right: WindowButton[]};

const KDE_GROUP = "org.kde.kdecoration2";
// 与 Breeze 装饰的出厂设置一致，用户未修改时 kwinrc 中不会写入这两个键。
const KDE_DEFAULT_LEFT = "MS";
const KDE_DEFAULT_RIGHT = "HIAX";
const KDE_BUTTONS: Record<string, WindowButton> = {I: "minimize", A: "maximize", X: "close"};

const isKdeSession = (env: NodeJS.ProcessEnv): boolean =>
    env.KDE_FULL_SESSION === "true" ||
    (env.XDG_CURRENT_DESKTOP || "").split(":").some(item => item.trim().toUpperCase() === "KDE");

// KDE 配置按 XDG 目录层叠：系统目录在前、用户目录在后，后读取的文件覆盖先前的值。
// XDG_CONFIG_DIRS 中靠前的目录优先级更高，因此反向读取。
const getKwinrcPaths = (env: NodeJS.ProcessEnv, home = os.homedir()): string[] => {
    const systemDirs = (env.XDG_CONFIG_DIRS || "/etc/xdg").split(":").filter(item => path.isAbsolute(item));
    const userDir = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ?
        env.XDG_CONFIG_HOME : path.join(home, ".config");
    return [...systemDirs.reverse(), userDir].map(dir => path.join(dir, "kwinrc"));
};

// 只解析目标组中的普通键；键名后的 [$i] 等标记表示不可被后续文件覆盖，带语言后缀的本地化键不参与。
const readKdeGroup = (texts: string[], group: string): Map<string, string> => {
    const values = new Map<string, string>();
    const immutable = new Set<string>();
    let locked = false;
    for (const text of texts) {
        if (locked) break;
        let inGroup = false;
        let groupImmutable = false;
        text.split(/\r?\n/).forEach(rawLine => {
            const line = rawLine.trim();
            if (!line || line.startsWith("#") || line.startsWith(";")) {
                return;
            }
            const header = /^\[(.*?)\](\[\$[a-z]+\])?$/.exec(line);
            if (header) {
                inGroup = header[1] === group;
                groupImmutable = inGroup && (header[2] || "").includes("i");
                // 整组锁定时，低优先级配置中未写出的键也不能由用户覆盖。
                if (groupImmutable) locked = true;
                return;
            }
            if (!inGroup) {
                return;
            }
            const separator = line.indexOf("=");
            if (separator < 1) {
                return;
            }
            const key = /^([^[]+?)\s*(\[\$([a-z]+)\])?\s*$/.exec(line.slice(0, separator));
            if (!key || immutable.has(key[1])) {
                return;
            }
            values.set(key[1], line.slice(separator + 1).trim());
            if (groupImmutable || (key[3] || "").includes("i")) {
                immutable.add(key[1]);
            }
        });
    }
    return values;
};

// 同一按钮只保留第一次出现的位置，左侧优先，与按钮在页面中只渲染一次保持一致。
const parseWindowButtonLayout = (left: string, right: string): WindowButtonLayout => {
    const seen = new Set<WindowButton>();
    const pick = (value: string) => Array.from(value).reduce<WindowButton[]>((buttons, letter) => {
        const button = KDE_BUTTONS[letter];
        if (button && !seen.has(button)) {
            seen.add(button);
            buttons.push(button);
        }
        return buttons;
    }, []);
    const leftButtons = pick(left);
    return {left: leftButtons, right: pick(right)};
};

// 非 KDE 会话返回 undefined，渲染进程沿用默认的右侧“最小化、最大化、关闭”布局。
const getKdeWindowButtonLayout = (env: NodeJS.ProcessEnv = process.env, platform = process.platform,
    readFile: (file: string) => string = file => fs.readFileSync(file, "utf8")): WindowButtonLayout | undefined => {
    if (platform !== "linux" || !isKdeSession(env)) {
        return;
    }
    const texts: string[] = [];
    getKwinrcPaths(env).forEach(file => {
        try {
            texts.push(readFile(file));
        } catch {
            // 配置文件不存在或无法读取时使用其他层级或出厂值。
        }
    });
    const group = readKdeGroup(texts, KDE_GROUP);
    return parseWindowButtonLayout(group.get("ButtonsOnLeft") ?? KDE_DEFAULT_LEFT,
        group.get("ButtonsOnRight") ?? KDE_DEFAULT_RIGHT);
};

export {getKdeWindowButtonLayout, getKwinrcPaths, isKdeSession, parseWindowButtonLayout, readKdeGroup};
export type {WindowButton, WindowButtonLayout};
