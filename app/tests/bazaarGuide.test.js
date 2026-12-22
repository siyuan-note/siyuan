const assert = require("node:assert/strict");
const {readFileSync, readdirSync} = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");

const appRoot = path.resolve(__dirname, "..");
const keys = [
    "sortByReleaseTimeDesc", "sortByReleaseTimeAsc",
    "bazaarHideUnsupportedVersion", "bazaarHideIncompatiblePlatform",
];
const readJSON = file => JSON.parse(readFileSync(path.join(appRoot, file), "utf8"));
const textContent = node => (node.Data ?? node.TextMarkTextContent ?? "") +
    (node.Children ?? []).map(textContent).join("");
const guides = [
    {
        language: "en",
        file: "guide/20210808180117-6v0mkxr/20200923234011-ieuun1p/20210808180303-axh6q1d/20200924095938-a9p5450.sy",
        installationSection: "20201225221416-enetgqg",
        referenceSection: "20261128154110-ne4hl8i",
        filterTerms: ["filter icon to the left of the search field", "open a menu", "separately or together", "off by default", "each package type", "Downloaded and update lists are unaffected"],
        releaseTerms: ["first listing time", "missing or invalid dates appear last"],
    },
    {
        language: "zh-CN",
        file: "guide/20210808180117-czj9bvb/20200812220555-lj3enxa/20210808180320-qgr0b3q/20200922102318-oz84yu3.sy",
        installationSection: "20201225215903-j4268ow",
        referenceSection: "20261128154110-84rk3e5",
        filterTerms: ["搜索框左侧的筛选图标", "菜单中", "分别或同时", "默认不勾选", "按包类型保存", "不影响已下载和更新列表"],
        releaseTerms: ["首次收录时间", "缺失或无效的时间排在末尾"],
    },
    {
        language: "zh-TW",
        file: "guide/20211226090932-5lcq56f/20211226115423-d5z1joq/20211226121109-f060fkg/20211226121326-v5kpxfp.sy",
        installationSection: "20211226121625-afma4ct",
        referenceSection: "20261128154110-4xs436q",
        filterTerms: ["搜尋框左側的篩選圖示", "選單中", "分別或同時", "預設不勾選", "按套件類型儲存", "不影響已下載和更新清單"],
        releaseTerms: ["首次收錄時間", "缺失或無效的時間排在末尾"],
    },
    {
        language: "ja",
        file: "guide/20240530133126-axarxgx/20240530101000-4qitucx/20240530101000-xr22qn8/20240530101000-bpj42r0.sy",
        installationSection: "20240530101000-foh7a5f",
        referenceSection: "20261128154110-gg0kaqr",
        filterTerms: ["検索欄の左にあるフィルターアイコン", "メニューを開き", "個別に、または同時に", "初期状態では無効", "パッケージの種類ごとに保存", "ダウンロード済み一覧と更新一覧には影響しません"],
        releaseTerms: ["初回掲載日時", "日時が欠けているか無効なパッケージは末尾"],
    },
    {
        language: "ru",
        file: "guide/20261122113000-kt3e4wz/20261122113000-m9xlls7/20261122113000-s7bz5p5/20261122113000-ues0d7c.sy",
        installationSection: "20261122113000-42ny9xb",
        referenceSection: "20261128154110-iigrfpu",
        filterTerms: ["значок фильтра слева от строки поиска", "в меню", "по отдельности или вместе", "По умолчанию оба пункта не отмечены", "для каждого типа пакетов", "не затрагивая списки загруженных пакетов и обновлений"],
        releaseTerms: ["времени первого добавления", "отсутствующей или некорректной датой размещаются в конце списка"],
    },
];

test("marketplace release sorting and compatibility filters have complete translated labels", () => {
    const english = readJSON("appearance/langs/en.json");
    const files = readdirSync(path.join(appRoot, "appearance/langs")).filter(file => file.endsWith(".json"));
    for (const file of files) {
        const language = readJSON(`appearance/langs/${file}`);
        for (const key of keys) {
            assert.equal(typeof language[key], "string", `${file}: ${key}`);
            assert.ok(language[key].trim(), `${file}: ${key}`);
            assert.doesNotMatch(language[key], /[.。।…]$/, `${file}: ${key}`);
            if (file !== "en.json") {
                assert.notEqual(language[key], english[key], `${file}: ${key} must be translated`);
            }
        }
        assert.equal(new Set(keys.map(key => language[key])).size, keys.length, file);
    }
});

for (const guide of guides) {
    test(`${guide.language} marketplace guide explains online filters and first-listing sorting in the reference`, () => {
        const document = readJSON(guide.file);
        assert.equal(document.Type, "NodeDocument");
        assert.equal(document.ID, path.basename(guide.file, ".sy"));
        assert.equal(document.Properties.id, document.ID);
        const installationIndex = document.Children.findIndex(node => node.ID === guide.installationSection);
        assert.ok(installationIndex >= 0);
        assert.equal(document.Children[installationIndex].Type, "NodeHeading");
        assert.equal(document.Children[installationIndex + 1]?.Type, "NodeList");
        const sectionIndex = document.Children.findIndex(node => node.ID === guide.referenceSection);
        assert.ok(sectionIndex > installationIndex);
        const heading = document.Children[sectionIndex];
        assert.equal(heading.Type, "NodeHeading");
        assert.equal(heading.HeadingLevel, 2);
        assert.equal(heading.Properties.id, heading.ID);
        assert.match(heading.Properties.updated, /^\d{14}$/);
        assert.ok(heading.Properties.updated >= heading.ID.slice(0, 14));
        assert.ok(document.Properties.updated >= heading.Properties.updated);
        const section = [];
        for (const node of document.Children.slice(sectionIndex + 1)) {
            if (node.Type === "NodeHeading" && node.HeadingLevel <= heading.HeadingLevel) {
                break;
            }
            section.push(node);
        }
        const language = readJSON(`appearance/langs/${guide.language}.json`);
        const customOrder = section.find(node => node.Children?.some(child =>
            child.TextMarkType === "kbd" && child.TextMarkTextContent === language.customSort));
        assert.deepEqual(customOrder.Children.filter(child => child.TextMarkType === "kbd")
            .map(child => child.TextMarkTextContent), [language.downloaded, language.plugin, language.customSort]);
        const paragraphs = keys.map(key => {
            const matches = section.filter(node => node.Type === "NodeParagraph" &&
                node.Children?.some(child => child.Type === "NodeTextMark" &&
                    child.TextMarkType === "kbd" && child.TextMarkTextContent === language[key]));
            assert.equal(matches.length, 1, `${guide.language}: ${key}`);
            return matches[0];
        });
        assert.equal(paragraphs[0], paragraphs[1]);
        assert.equal(paragraphs[2], paragraphs[3]);
        assert.notEqual(paragraphs[0], paragraphs[2]);
        for (const term of guide.filterTerms) {
            assert.ok(textContent(paragraphs[2]).includes(term), `${guide.language}: ${term}`);
        }
        for (const term of guide.releaseTerms) {
            assert.ok(textContent(paragraphs[0]).includes(term), `${guide.language}: ${term}`);
        }
        for (const paragraph of new Set(paragraphs)) {
            assert.match(paragraph.ID, /^\d{14}-[a-z0-9]{7}$/);
            assert.equal(paragraph.Properties.id, paragraph.ID);
            assert.match(paragraph.Properties.updated, /^\d{14}$/);
            assert.ok(paragraph.Properties.updated >= paragraph.ID.slice(0, 14));
            assert.ok(heading.Properties.updated >= paragraph.Properties.updated);
            assert.ok(document.Properties.updated >= paragraph.Properties.updated);
            assert.match(textContent(paragraph), /[.。]$/);
            for (const inline of paragraph.Children) {
                assert.ok(["NodeText", "NodeTextMark"].includes(inline.Type));
                assert.equal(inline.ID, undefined);
                assert.equal(inline.Properties?.id, undefined);
            }
        }
    });
}
