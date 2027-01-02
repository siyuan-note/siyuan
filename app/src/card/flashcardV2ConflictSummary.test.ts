import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {compile, Logger} from "sass";
import {canRunBrowser, runBrowserCase} from "../datePicker/test/browser";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {flashcardV2ConflictSummary, FlashcardV2ConflictProgress} from "./flashcardV2ConflictSummary";

test("conflict summaries show named settings without guessing unknown payload shapes", () => {
    assert.deepEqual(flashcardV2ConflictSummary({name: "<Deck>", newLimit: 0, reviewLimit: 20, unknown: "hidden"},
        {name: "Name", flashcardNewCardLimit: "New", flashcardReviewCardLimit: "Review"}), [
        {label: "Name", value: '"<Deck>"', different: false}, {label: "New", value: "0", different: false},
        {label: "Review", value: "20", different: false},
    ]);
    const invalid: unknown[] = [null, [], "text", {name: {nested: "not a name"}}];
    for (const payload of invalid) {
        assert.deepEqual(flashcardV2ConflictSummary(payload, {name: "Name"}), []);
    }
});

test("equal numeric limits distinguish shared and independent preset allowances", () => {
    const versions = [{reviewLimit: 40}, {reviewLimit: 40, includeNewInReviewLimit: true}];
    const language = {flashcardReviewCardLimit: "Old cards", flashcardDailyTotalLimit: "Total"};
    assert.deepEqual(versions.map(value => flashcardV2ConflictSummary(value, language, versions)[0]), [
        {label: "Old cards", value: "40", different: true}, {label: "Total", value: "40", different: true},
    ]);
});

test("each version shows the same known fields and distinguishes missing, empty and zero", () => {
    const versions = [{name: "", newLimit: 0}, {name: "Deck"}, {name: "Deck", newLimit: null}];
    const language = {name: "Name", flashcardNewCardLimit: "New", flashcardConflictMissingValue: "Absent"};
    const summaries = versions.map(value => flashcardV2ConflictSummary(value, language, versions));
    assert.deepEqual(summaries.map(fields => fields.map(field => field.label)), [
        ["Name", "New"], ["Name", "New"], ["Name", "New"],
    ]);
    assert.equal(summaries[0][0].value, '""');
    assert.equal(summaries[0][1].value, "0");
    assert.equal(summaries[1][1].value, "Absent");
    assert.equal(summaries[2][1].value, "null");
    assert.ok(summaries.every(fields => fields.every(field => field.different)));
});

test("comparison uses raw values and does not infer equality of unknown fields", () => {
    const versions = [{newLimit: 0, custom: "first"}, {newLimit: "0", custom: "second"}];
    assert.ok(flashcardV2ConflictSummary(versions[0], {flashcardNewCardLimit: "New"}, versions)[0].different);
    assert.equal(flashcardV2ConflictSummary(versions[0], {flashcardNewCardLimit: "New"}, versions)[0].value, "0");
    assert.equal(flashcardV2ConflictSummary(versions[1], {flashcardNewCardLimit: "New"}, versions)[0].value, '"0"');
    const nulls = [{name: null}, {name: "null"}];
    assert.deepEqual(nulls.map(payload => flashcardV2ConflictSummary(payload, {name: "Name"}, nulls)[0].value),
        ["null", '"null"']);
    assert.deepEqual(flashcardV2ConflictSummary({custom: "first"}, {}, [{custom: "first"}, {custom: "second"}]), []);
});

test("source reference summaries identify only block targets and compare deleted versions", () => {
    const versions = [{entityType: "block", entityID: "block-1"}, {}];
    const lang = {targetBlockID: "Block ID", flashcardConflictMissingValue: "Absent"};
    assert.deepEqual(versions.map(value => flashcardV2ConflictSummary(value, lang, versions, "cardSourceRef")[0]), [
        {label: "Block ID", value: '"block-1"', different: true},
        {label: "Block ID", value: "Absent", different: true},
    ]);
    assert.deepEqual(flashcardV2ConflictSummary(versions[0], lang, versions, "card"), []);
    assert.deepEqual(flashcardV2ConflictSummary(versions[0], lang, [...versions, {entityType: "asset", entityID: "a"}], "cardSourceRef"), []);
});

test("partial conflict resolution resumes only unresolved groups after a failed request", async () => {
    const progress = new FlashcardV2ConflictProgress();
    const calls: number[] = [];
    assert.equal(await progress.resolve(3, async index => {
        calls.push(index);
        return index !== 1;
    }), false);
    assert.equal(progress.count, 1);
    assert.equal(await progress.resolve(3, async index => { calls.push(index); return true; }), true);
    assert.deepEqual(calls, [0, 1, 1, 2]);
    assert.equal(progress.count, 3);
});

test("a thrown request preserves completed conflict groups for retry", async () => {
    const progress = new FlashcardV2ConflictProgress();
    await assert.rejects(progress.resolve(2, async index => {
        if (index === 1) { throw new Error("offline"); }
        return true;
    }), /offline/);
    assert.equal(progress.count, 1);
    assert.equal(await progress.resolve(2, async index => { assert.equal(index, 1); return true; }), true);
});

test("conflict UI keeps full escaped JSON, marks deleted revisions and uses retry-safe form submission", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const conflict = source.slice(source.indexOf("const openFlashcardV2Conflicts ="),
        source.indexOf("interface IFlashcardManagementDialog"));
    assert.match(conflict, /<details class="card__v2-disclosure"><summary>\$\{flashcardV2DisclosureIcon\}<span>JSON<\/span><\/summary>/);
    assert.match(conflict, /escapeHtml\(payload \|\| "null"\)/);
    assert.doesNotMatch(conflict, /slice\(0, 4000\)/);
    assert.match(conflict, /revision.deleted \?/);
    assert.match(conflict, /field.different \? `<mark>\$\{escapeHtml\(field.value\)\}/);
    assert.match(conflict, /submitFlashcardV2Form\(dialog.element/);
    assert.match(conflict, /operations\[index\]\(payload\)/);
    assert.match(conflict, /beforeClose: .*aria-busy/);
    assert.match(conflict, /undefined, undefined, undefined, 30000/);
});

test("conflict dialog reports actual saves and retries from the failed group on desktop and mobile", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const forms = readFileSync("src/card/flashcardV2Form.ts", "utf8");
    const summary = readFileSync("src/card/flashcardV2ConflictSummary.ts", "utf8");
    const script = transpileModule([
        summary,
        forms.slice(forms.indexOf("export const createFlashcardV2Operation"), forms.indexOf("// 展开错误字段")),
        forms.slice(forms.indexOf("export const submitFlashcardV2Form"), forms.indexOf("// 多选使用")),
        source.slice(source.indexOf("const openFlashcardV2Conflicts ="), source.indexOf("interface IFlashcardManagementDialog")),
    ].join("\n").replaceAll("export ", ""), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const css = compile("src/assets/scss/base.scss", {logger: Logger.silent}).css;
    const output = await runBrowserCase(async (data, styles) => {
        document.head.appendChild(document.createElement("style")).textContent = styles;
        const languages = JSON.parse(data.lang);
        const conflicts = [0, 1, 2].map(index => ({
            entityType: "cardSourceRef", entityID: String(index), selectedRevisionID: "a",
            revisions: ["a", "b"].map(revisionID => ({revisionID, updatedAt: 1000,
                payload: {entityType: "block", entityID: "20260101000000-" + revisionID.repeat(7)}})),
        }));
        for (const mobile of [false, true]) {
            const messages: string[] = [];
            const requests: Array<{id: string, op: string, finish: (save: boolean) => void}> = [];
            let refreshes = 0;
            const wrapper = document.createElement("div");
            wrapper.className = "b3-dialog b3-dialog--open";
            document.documentElement.dataset.themeMode = mobile ? "dark" : "light";
            const root = wrapper.appendChild(document.createElement("div"));
            root.className = "b3-dialog__container";
            root.style.cssText = mobile ? "width:320px;height:500px;font-size:22px" : "width:760px;height:600px";
            document.body.replaceChildren(wrapper);
            const open = new Function("window", "Dialog", "fetchPost", "isMobile", "showMessage", "genUUID", "escapeHtml", "escapeAttr",
                "flashcardV2DisclosureIcon", data.script + "\nreturn openFlashcardV2Conflicts;")({siyuan: {languages}}, class {
                element = root;
                constructor(private options: {content: string, destroyCallback: () => void}) { root.innerHTML = options.content; }
                destroy() { this.options.destroyCallback(); root.remove(); }
            }, (url: string, body: {entityID: string, operationID: string}, done: (value?: unknown) => void) => {
                if (url.endsWith("/listConflicts")) { return done({data: conflicts}); }
                return new Promise<void>(resolve => requests.push({id: body.entityID, op: body.operationID,
                    finish: save => { if (save) { done(); } resolve(); }}));
            }, () => mobile, (message: string) => messages.push(message), () => String(requests.length),
            (value: string) => value, (value: string) => value, "");
            open(() => refreshes++);
            const buttons = root.querySelectorAll<HTMLButtonElement>("button");
            const status = root.querySelector<HTMLElement>('[role="status"]');
            const tick = () => new Promise(resolve => setTimeout(resolve, 0));
            buttons[1].click();
            buttons[1].click();
            if (!root.textContent.includes("卡源引用") || !root.textContent.includes("目标块 ID") ||
                !buttons[0].disabled || !buttons[1].disabled || status.textContent !== "正在解决冲突 0/3" ||
                requests.length !== 1 || !status.offsetHeight || status.parentElement.scrollWidth > root.clientWidth ||
                status.getBoundingClientRect().bottom > root.getBoundingClientRect().bottom) {
                throw Error("Missing initial progress or duplicate submission");
            }
            requests[0].finish(true);
            await tick();
            if (String(status.textContent) !== "正在解决冲突 1/3") { throw Error("Incorrect progress"); }
            requests[1].finish(false);
            await tick();
            const radios = root.querySelectorAll<HTMLInputElement>("input");
            if (!radios[0].disabled || radios[2].disabled || buttons[1].disabled || String(status.textContent) !== "已解决冲突 1/3" ||
                messages[0] !== languages.flashcardSaveFailed) { throw Error("Failed groups should remain editable"); }
            buttons[1].click();
            if (requests[2].op !== requests[1].op) { throw Error("Retry lost operation ID"); }
            requests[2].finish(true);
            await tick();
            requests[3].finish(true);
            await tick();
            if (root.isConnected || refreshes !== 1 || requests.map(item => item.id).join() !== "0,1,1,2" ||
                messages.at(-1) !== "已解决冲突 3/3") { throw Error("Incorrect completion"); }
        }
        return "ok";
    }, {script, lang: readFileSync("appearance/langs/zh-CN.json", "utf8")}, css, {show: false});
    assert.equal(output.trim(), "ok");
});
