import * as assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

test("scope entry and dialog titles use the same complete phrase in every language", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const policy = source.slice(source.indexOf("const openFlashcardV2StudyPolicy ="));
    const title = policy.slice(policy.indexOf("title:"), policy.indexOf("width:"));
    const languages = readdirSync("appearance/langs").filter(name => name.endsWith(".json"));
    assert.ok(languages.includes("en.json"));
    for (const language of languages) {
        const strings = JSON.parse(readFileSync(`appearance/langs/${language}`, "utf8"));
        for (const scopeType of ["document", "notebook"]) {
            const key = scopeType === "document" ? "flashcardDocumentSettings" : "flashcardNotebookSettings";
            assert.ok(typeof strings[key] === "string" && strings[key].length > 0);
            const context = {window: {siyuan: {languages: strings}}, scopeType};
            const labelLine = source.split("\n").find(line => line.startsWith(`<span data-type="${scopeType}Policy"`));
            assert.ok(labelLine);
            const markup = runInNewContext(`\`${labelLine}\``, context) as string;
            assert.ok(markup.includes(`aria-label="${strings[key]}"`), `${language}: ${scopeType}`);
            assert.equal(runInNewContext(`({${title}}).title`, context), strings[key]);
            assert.doesNotMatch(markup, /undefined/);
        }
    }
    assert.doesNotMatch(source, /languages\.notebook\b/);
});

test("scope settings hide the target date and preserve its stored value when saving", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const policy = source.slice(source.indexOf("const openFlashcardV2StudyPolicy ="),
        source.indexOf("export const openFlashcardV2ScopeSettings ="));
    const script = transpileModule(policy + '\nopenFlashcardV2StudyPolicy("document", "scope", []);', {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    for (const targetDate of [undefined, 0, 1787000000123]) {
        let save: () => void;
        let saved: {targetDate?: number; expectedRevisionID?: string};
        const scope = {priority: "exam", defaultPreset: "preset"};
        class Dialog {
            element = {
                querySelector: (selector: string) => {
                    const field = selector.match(/data-type="([^"]+)"/)?.[1];
                    assert.ok(field in scope);
                    return {value: scope[field as keyof typeof scope]};
                },
                querySelectorAll: () => [{addEventListener() {}}, {addEventListener: (_event: string, action: () => void) => { save = action; }}],
            };
            constructor({content}: {content: string}) {
                assert.doesNotMatch(content, /targetDate|datetime-local/);
            }
        }
        runInNewContext(script, {
            window: {siyuan: {languages: {}}}, Dialog, isMobile: () => false,
            priorityLabel: String, escapeHtml: String, genUUID: () => "operation",
            isFlashcardStudyPolicy: () => true, readFlashcardV2Revision: (value: unknown) => value,
            fetchPost: (path: string, request: typeof saved, callback: (response: unknown) => void) => {
                if (path.endsWith("/getStudyPolicy")) {
                    callback({data: {found: true, revision: {revisionID: "revision", payload: {targetDate}}}});
                } else {
                    saved = request;
                }
            },
        });
        save();
        assert.equal(saved.targetDate, targetDate);
        assert.equal(saved.expectedRevisionID, "revision");
    }
});
