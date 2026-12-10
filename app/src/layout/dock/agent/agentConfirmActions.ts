import {escapeHtml} from "../../../util/escape";

const blockID = /^\d{14}-[a-z0-9]{7}$/;
const blockFields: Record<string, readonly string[]> = {
    block: ["id", "ids", "parentID", "previousID", "nextID"], document: ["id", "parentID"],
    database: ["blockID"], attr: ["id", "ids"], asset: ["id", "parentID", "previousID", "nextID"],
    export: ["id"], image: ["documentID"], inbox: ["parentID"], outline: ["id"], pdf: ["id"],
    ref: ["id"], template: ["id"],
};

const isBlockArgument = (tool: string, action: unknown, key: string, value: unknown) => {
    const databasePosition = tool === "database" && action === "create" && ["parentID", "nextID", "previousID"].includes(key);
    if (!databasePosition && !(Object.hasOwn(blockFields, tool) && blockFields[tool].includes(key))) {
        return false;
    }
    if (key === "ids") {
        const ids = typeof value === "string" ? value.split(",").map(id => id.trim()) : value;
        return Array.isArray(ids) && ids.every(id => typeof id === "string" && blockID.test(id));
    }
    return typeof value === "string" && blockID.test(value);
};

const argumentHTML = (text: string, linkIDs: boolean) => {
    const escaped = escapeHtml(text);
    return linkIDs ? escaped.replace(/\d{14}-[a-z0-9]{7}/g, id => `<a href="siyuan://blocks/${id}">${id}</a>`) : escaped;
};

export const renderAgentConfirmArgs = (tool: string, args: Record<string, unknown>) => {
    const fields: string[] = [];
    for (const [key, value] of Object.entries(args)) {
        const json = JSON.stringify(value, null, 2);
        if (json !== undefined) {
            const html = argumentHTML(json.replaceAll("\n", "\n  "), isBlockArgument(tool, args.action, key, value));
            fields.push("  " + escapeHtml(JSON.stringify(key)) + ": " + html);
        }
    }
    return fields.length ? "{\n" + fields.join(",\n") + "\n}" : "{}";
};

export const renderAgentConfirmDetails = (tool: string, category: string, args: Record<string, unknown>, lang: Record<string, string>) => {
    const action = typeof args.action === "string" ? args.action : "";
    const verbs: Record<string, string> = {
        "block.append": lang.agentConfirmAppendBlocks, "block.prepend": lang.agentConfirmPrependBlocks,
        "document.rename": lang.rename, "document.create": lang.configGroupNewDocument,
        "document.move": lang.move, "document.delete": lang.delete, "block.delete": lang.delete,
        "block.update": lang.update, "block.move": lang.move, "database.item_remove": lang.remove,
        "database.item_add": lang.addAttr, "database.item_update": lang.update,
    };
    const actionName = verbs[tool + "." + action] || action;
    const header = escapeHtml(category) + (actionName ? ` · ${escapeHtml(actionName)}` : "");
    const targets = ["parentID", "id", "blockID", "previousID", "nextID", "notebook", "avID", "path", "url", "title", "query"];
    const fields = Object.entries(args).filter(([key]) => key !== "action" || !action)
        .sort(([a], [b]) => Number(targets.includes(b)) - Number(targets.includes(a)));
    const fieldLabels: Record<string, string> = {parentID: lang.flashcardManagementParentBlock, title: lang.title,
        notebook: lang.agentCatNotebook, avID: lang.database, id: tool === "database" ? lang.database : "", name: lang.name};
    const rows = fields.map(([key, value]) => {
        const text = typeof value === "string" ? value : JSON.stringify(value);
        const preview = text.length > 180 ? text.slice(0, 180) + "..." : text;
        const label = Object.hasOwn(fieldLabels, key) && fieldLabels[key] || key;
        const linkIDs = isBlockArgument(tool, action, key, value);
        const blockTarget = linkIDs && typeof value === "string" && blockID.test(value);
        return `<dt>${escapeHtml(label)}</dt><dd${blockTarget ? ' data-agent-block-target="' + value + '"' : ""}>${argumentHTML(preview || '""', linkIDs)}</dd>`;
    }).join("");
    const parameters = (rows ? `<dl class="agent-chat__confirm-fields">${rows}</dl>` : "") +
        `<details class="agent-chat__confirm-raw"><summary>${escapeHtml(lang.agentConfirmRawArgs)}</summary>` +
        `<pre class="agent-chat__confirm-args">${renderAgentConfirmArgs(tool, args)}</pre></details>`;
    return {header, parameters};
};

export const genAgentConfirmActionButtons = (forced: boolean, labels: {
    reject: string;
    approve: string;
    allowSession: string;
    allowSessionDescription: string;
}) => '<button class="b3-button b3-button--cancel agent-chat__confirm-reject">' + labels.reject + "</button>" +
    '<button class="b3-button b3-button--text agent-chat__confirm-approve">' + labels.approve + "</button>" +
    (forced ? "" : '<button class="b3-button b3-button--text agent-chat__confirm-always ariaLabel" data-position="n" aria-label="' +
        labels.allowSessionDescription + '">' + labels.allowSession + "</button>");
