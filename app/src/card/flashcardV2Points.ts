import {openFlashcardBlockSearch} from "./flashcardV2ImageControls";
import {bindFlashcardReorder} from "./flashcardV2Reorder";
import {escapeHtml} from "../util/escape";

// 多行卡和选择题各自维护草稿，增减和排序不修改正文。正确答案跟随块，提交时才转换成选项下标。
export const bindFlashcardPoints = (root: HTMLElement, blockIDs: string[], summary: (id: string) => string,
    changed: () => void, choice?: {multiple: boolean, correctIDs: string[], name: string}) => {
    const lang = window.siyuan.languages;
    const addLabel = choice ? lang.flashcardAddOption : lang.flashcardAddPoint;
    const minimum = choice ? 2 : 1;
    let multiple = choice?.multiple;
    const correct = new Set(choice?.correctIDs);
    const points = blockIDs.slice(1).map(id => ({id, text: summary(id)}));
    const ids = () => [blockIDs[0], ...points.map(point => point.id)];
    root.innerHTML = `<div class="b3-label__text">${escapeHtml(choice ? lang.flashcardCorrectAnswer : lang.flashcardMultiLinePoint)}</div>
<div data-type="points"></div>
<div><button type="button" class="b3-button b3-button--outline">${escapeHtml(addLabel)}</button></div>`;
    const list = root.querySelector<HTMLElement>('[data-type="points"]');
    const add = root.querySelector("button");
    const refreshHandles = bindFlashcardReorder(list, (from, to) => {
        points.splice(to, 0, ...points.splice(from, 1));
        render();
        changed();
    });
    const render = (focusIndex?: number) => {
        list.replaceChildren();
        points.forEach((point, index) => {
            const row = document.createElement("div");
            row.className = "card__v2-point";
            row.setAttribute("role", "group");
            row.setAttribute("aria-label", point.text);
            const label = document.createElement("span");
            label.className = "fn__flex-1 ft__breakword";
            label.textContent = point.text;
            if (choice) {
                const option = document.createElement("label");
                option.className = "fn__flex fn__flex-1 card__v2-choice-source";
                const input = document.createElement("input");
                input.type = multiple ? "checkbox" : "radio";
                input.name = choice.name;
                input.checked = correct.has(point.id);
                input.addEventListener("change", () => {
                    if (!multiple) { correct.clear(); }
                    if (input.checked) {
                        correct.add(point.id);
                    } else {
                        correct.delete(point.id);
                    }
                    changed();
                });
                option.append(input, label);
                row.append(option);
            } else {
                row.append(label);
            }
            const unlink = document.createElement("button");
            unlink.type = "button";
            unlink.className = "block__icon block__icon--show block__icon--inset ariaLabel";
            unlink.setAttribute("aria-label", lang.flashcardImageUnlinkBlock);
            unlink.innerHTML = '<svg aria-hidden="true"><use xlink:href="#iconLinkOff"></use></svg>';
            unlink.disabled = points.length <= minimum;
            unlink.addEventListener("click", () => {
                points.splice(index, 1);
                correct.delete(point.id);
                render(Math.min(index, points.length - 1));
                changed();
            });
            row.append(unlink);
            list.append(row);
        });
        refreshHandles();
        if (focusIndex !== undefined) {
            (list.children[focusIndex].querySelector<HTMLButtonElement>("button:not(:disabled)") || add).focus();
        }
    };
    add.addEventListener("click", () => {
        openFlashcardBlockSearch(blockIDs[0], (id, text) => {
            if (!root.isConnected || ids().includes(id)) { return; }
            points.push({id, text});
            render(points.length - 1);
            changed();
        }, {title: addLabel, exclude: ids()});
    });
    render();
    return {
        ids,
        correctOptionIndexes: () => points.flatMap((point, index) => correct.has(point.id) ? [index] : []),
        setMultiple: (value: boolean) => {
            if (value === multiple) { return; }
            multiple = value;
            if (!multiple) {
                const first = points.find(point => correct.has(point.id));
                correct.clear();
                if (first) { correct.add(first.id); }
            }
            render();
        },
    };
};
