import {strict as assert} from "node:assert";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {browserSources, runBrowserCase} from "../../../datePicker/test/browser";

test("copying part of an Agent reply preserves display math in HTML and Markdown", async () => {
    const result = await runBrowserCase(async (sources, css) => {
        document.head.appendChild(document.createElement("style")).textContent = css;
        new Function(sources.lute)();
        new Function(sources.katex)();
        const lute = Lute.New();
        lute.SetProtyleWYSIWYG(true);
        lute.SetTextMark(true);
        lute.SetInlineMath(true);
        const {bindSelectionCopy} = new Function("exports", sources.copy + ";return exports;")({});
        document.body.innerHTML = '<main><div class="agent-chat__msg--ai"><div class="agent-chat__body"></div></div></main>';
        const messages = document.querySelector("main");
        const body = messages.querySelector(".agent-chat__body");
        body.innerHTML = lute.ProtylePreviewStr("", "Skip\n\n## Title\n\nBefore $a+b$ text\n\n$$\nx^2=y\n$$\n\n" +
            "**Between**\n\n$$\n\\begin{aligned}a&<b\\\\c&>d\\end{aligned}\n$$\n\nAfter skip");
        body.querySelectorAll('[data-subtype="math"]').forEach(math => {
            math.innerHTML = window.katex.renderToString(math.getAttribute("data-content"), {
                displayMode: math.tagName === "DIV", output: "html", macros: {}, trust: false, strict: () => "warn",
            }) + '<div class="protyle-icons">Copy</div>';
        });
        const original = body.innerHTML;
        const unbind = bindSelectionCopy(messages, lute);
        const copy = (start: Node, end: Node, offset: number) => {
            getSelection().setBaseAndExtent(start, 0, end, offset);
            const clipboardData = new DataTransfer();
            const event = new ClipboardEvent("copy", {clipboardData, bubbles: true, cancelable: true});
            document.body.dispatchEvent(event);
            return {handled: event.defaultPrevented, html: clipboardData.getData("text/html"), text: clipboardData.getData("text/plain")};
        };
        const title = body.querySelector("h2").firstChild;
        const end = body.lastElementChild.firstChild;
        const copied = copy(title, end, 5);
        const inlineOnly = copy(title, body.querySelector("h2").nextElementSibling.lastChild, 3);
        const other = messages.appendChild(body.parentElement.cloneNode(true) as HTMLElement);
        const across = copy(title, other.querySelector(".agent-chat__body").lastElementChild.firstChild, 5);
        unbind();
        const detached = copy(title, end, 5);
        return JSON.stringify({copied, unchanged: body.innerHTML === original,
            native: [inlineOnly.handled, across.handled, detached.handled],
            pasted: [lute.HTML2BlockDOM(copied.html), lute.Md2BlockDOM(copied.text)]});
    }, {
        ...browserSources({copy: "src/layout/dock/agent/selectionCopy.ts"}),
        lute: readFileSync("stage/protyle/js/lute/lute.min.js", "utf8"),
        katex: readFileSync("stage/protyle/js/katex/katex.min.js", "utf8"),
    }, ".katex-display { user-select: none; }", {show: false});
    const {copied, unchanged, native, pasted} = JSON.parse(result);
    assert.ok(copied.handled && unchanged);
    assert.deepEqual(native, [false, false, false]);
    assert.doesNotMatch(copied.html, /katex|protyle-icons|skip/i);
    assert.equal(copied.text, "## Title\n\nBefore $a+b$ text\n\n$$\nx^2=y\n$$\n\n**Between**\n\n" +
        "$$\n\\begin{aligned}a&<b\\\\c&>d\\end{aligned}\n$$\n\nAfter");
    for (const dom of pasted) {
        assert.equal(dom.match(/data-type="NodeMathBlock"/g)?.length, 2);
        assert.match(dom, /data-type="inline-math"/);
        assert.match(dom, /data-type="NodeHeading"/);
        assert.match(dom, /data-type="strong"/);
    }
});
