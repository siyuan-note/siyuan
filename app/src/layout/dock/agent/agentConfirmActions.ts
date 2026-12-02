import {escapeHtml} from "../../../util/escape";

const linkBlockIDs = (value: string) =>
    escapeHtml(value).replace(/(?<![\w-])\d{14}-[a-z0-9]{7}(?![\w-])/g,
        id => `<a href="siyuan://blocks/${id}">${id}</a>`);

export const renderAgentConfirmArgs = (args: Record<string, unknown>) => linkBlockIDs(JSON.stringify(args, null, 2));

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
        notebook: lang.agentCatNotebook, avID: lang.database, name: lang.name};
    const rows = fields.map(([key, value]) => {
        const text = typeof value === "string" ? value : JSON.stringify(value);
        const preview = text.length > 180 ? text.slice(0, 180) + "..." : text;
        const label = Object.hasOwn(fieldLabels, key) && fieldLabels[key] || key;
        const blockTarget = (tool === "block" || tool === "document") &&
            ["id", "parentID", "previousID", "nextID"].includes(key) && typeof value === "string" && /^\d{14}-[a-z0-9]{7}$/.test(value);
        return `<dt>${escapeHtml(label)}</dt><dd${blockTarget ? ' data-agent-block-target="' + value + '"' : ""}>${linkBlockIDs(preview || '""')}</dd>`;
    }).join("");
    const parameters = (rows ? `<dl class="agent-chat__confirm-fields">${rows}</dl>` : "") +
        `<details class="agent-chat__confirm-raw"><summary>${escapeHtml(lang.agentConfirmRawArgs)}</summary>` +
        `<pre class="agent-chat__confirm-args">${renderAgentConfirmArgs(args)}</pre></details>`;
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
