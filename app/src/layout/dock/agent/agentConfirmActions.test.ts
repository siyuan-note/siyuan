import * as assert from "node:assert/strict";
import test from "node:test";
import {genAgentConfirmActionButtons, renderAgentConfirmArgs, renderAgentConfirmDetails} from "./agentConfirmActions";

const labels = {
    reject: "Reject",
    approve: "Approve",
    allowSession: "Session Allow",
    allowSessionDescription: "Allow non-forced confirmations for this session",
};

test("approval summary identifies the action and parent before content, and retains complete raw arguments", () => {
    const args = {action: "append", data: "<img>".repeat(60), parentID: "20261126093000-abcdef0"};
    const lang = {agentConfirmAppendBlocks: "Append blocks", flashcardManagementParentBlock: "Parent", agentConfirmRawArgs: "Raw"};
    const detail = renderAgentConfirmDetails("block", "Block", args, lang);
    assert.equal(detail.header, "Block · Append blocks");
    assert.match(detail.parameters, /<dt>Parent<\/dt><dd data-agent-block-target="20261126093000-abcdef0"><a href=/);
    assert.ok(detail.parameters.indexOf("<dt>Parent") < detail.parameters.indexOf("<dt>data"));
    assert.match(detail.parameters, /\.\.\.<\/dd>/);
    assert.ok(detail.parameters.includes(renderAgentConfirmArgs(args)));
    assert.doesNotMatch(detail.parameters, /<img>|<details open/);
    const unknown = renderAgentConfirmDetails("plugin", "<plugin>", {action: "<custom>", constructor: "value"}, lang);
    assert.equal(unknown.header, "&lt;plugin> · &lt;custom>");
    assert.match(unknown.parameters, /<dt>constructor<\/dt><dd>value/);
});

test("forced confirmations omit session approval", () => {
    const html = genAgentConfirmActionButtons(true, labels);

    assert.match(html, /agent-chat__confirm-reject/);
    assert.match(html, /agent-chat__confirm-approve/);
    assert.doesNotMatch(html, /agent-chat__confirm-always/);
});

test("risk-based confirmations offer session approval", () => {
    const html = genAgentConfirmActionButtons(false, labels);

    assert.match(html, /agent-chat__confirm-always/);
    assert.match(html, /Allow non-forced confirmations for this session/);
});

test("confirmation arguments link standalone block IDs and escape all other content", () => {
    const first = "20261126093000-abcdef0";
    const second = "20261126093000-abcdef1";
    const args = {ids: [first, second], text: `<img src=x> & ${first}suffix prefix-${second}`};
    const html = renderAgentConfirmArgs(args);

    assert.match(html, /&lt;img src=x> &amp;/);
    assert.deepEqual(Array.from(html.matchAll(/<a href="siyuan:\/\/blocks\/([^"]+)">\1<\/a>/g), match => match[1]), [first, second]);
    assert.equal(html.replace(/<\/?a\b[^>]*>/g, "").replaceAll("&lt;", "<").replaceAll("&amp;", "&"),
        JSON.stringify(args, null, 2));
});
