import {openFlashcardBlockSearch} from "./flashcardV2ImageControls";
import {escapeAttr, escapeHtml} from "../util/escape";

// 要点的顺序只用于预览和保存多行卡，不改变正文或其他题型的选块顺序。
export const bindFlashcardPoints = (root: HTMLElement, blockIDs: string[], summary: (id: string) => string,
    changed: () => void) => {
    const lang = window.siyuan.languages;
    const points = blockIDs.slice(1).map(id => ({id, text: summary(id)}));
    const ids = () => [blockIDs[0], ...points.map(point => point.id)];
    root.innerHTML = `<div class="b3-label__text">${escapeHtml(lang.flashcardMultiLinePoint)}</div>
<div data-type="points"></div>
<div><button type="button" class="b3-button b3-button--outline">${escapeHtml(lang.flashcardAddPoint)}</button></div>`;
    const list = root.querySelector<HTMLElement>('[data-type="points"]');
    const add = root.querySelector("button");
    const actions = [
        {icon: "iconUp", label: lang.moveToUp, offset: -1},
        {icon: "iconDown", label: lang.moveToDown, offset: 1},
        {icon: "iconLinkOff", label: lang.flashcardImageUnlinkBlock, offset: 0},
    ];
    const render = (focusIndex?: number, actionIndex?: number) => {
        list.replaceChildren();
        points.forEach((point, index) => {
            const row = document.createElement("div");
            row.className = "card__v2-point";
            row.setAttribute("role", "group");
            row.setAttribute("aria-label", point.text);
            const label = document.createElement("span");
            label.className = "fn__flex-1 ft__breakword";
            label.textContent = point.text;
            row.append(label);
            for (const [position, {icon, label, offset}] of actions.entries()) {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "block__icon block__icon--show ariaLabel";
                button.setAttribute("aria-label", label);
                button.innerHTML = `<svg aria-hidden="true"><use xlink:href="#${escapeAttr(icon)}"></use></svg>`;
                const target = index + offset;
                button.disabled = offset ? target < 0 || target >= points.length : points.length === 1;
                button.addEventListener("click", () => {
                    points.splice(index, 1);
                    if (offset) { points.splice(target, 0, point); }
                    render(Math.min(target, points.length - 1), position);
                    changed();
                });
                row.append(button);
            }
            list.append(row);
        });
        if (focusIndex !== undefined) {
            const row = list.children[focusIndex];
            const preferred = row.querySelectorAll("button")[actionIndex];
            (preferred && !preferred.disabled ? preferred : row.querySelector<HTMLButtonElement>("button:not(:disabled)") || add).focus();
        }
    };
    add.addEventListener("click", () => {
        openFlashcardBlockSearch(blockIDs[0], (id, text) => {
            if (!root.isConnected || ids().includes(id)) { return; }
            points.push({id, text});
            render(points.length - 1, 0);
            changed();
        }, {title: lang.flashcardAddPoint, exclude: ids()});
    });
    render();
    return ids;
};
