import type {App} from "../../index";
import type {PreBlockRefGroup} from "../../types/api";
import {Model} from "../Model";
/// #if MOBILE
import {showMobileFilterInput} from "../../mobile/dock/mobileFilterInput";
/// #endif
import {toggleMenu} from "../../menus/menuToggle";
import {escapeHtmlTextAndAttr as escape} from "../../util/escape";
import {fetchSyncPost} from "../../util/fetch";
import {bindPanelSearch} from "./panelSearch";
import {bindPreRefGroup} from "../../protyle/hint/preRefGroup";
import {getPreRefGroups, type PreRefSort} from "./preRefList";

export class PreRef extends Model {
    private groups: PreBlockRefGroup[] = [];
    private readonly folded = new Set<string>();
    private grouped = true;
    private sort: PreRefSort = "refCountDESC";
    private revision = 0;
    private lastView: string;
    private timer: number;
    private observer: IntersectionObserver;
    private readonly list: HTMLElement;
    private readonly input: HTMLInputElement;
    private readonly count: HTMLElement;
    private readonly signal = new AbortController();
    private rows = new AbortController();

    constructor(app: App, public readonly element: HTMLElement, minimize?: () => void) {
        super({app});
        const lang = window.siyuan.languages;
        const mobile = !minimize;
        const icon = (action: string, label: string, name: string) =>
            mobile ? `<svg data-type="${action}" class="toolbar__icon" aria-label="${escape(label)}"><use xlink:href="#${name}"></use></svg>` :
                `<button type="button" class="block__icon ariaLabel" data-type="${action}" aria-label="${escape(label)}" data-position="north"><svg><use xlink:href="#${name}"></use></svg></button>`;
        element.classList.add("sy__preRef", "fn__flex-column", "file-tree");
        if (minimize) element.classList.add("dockPanel");
        element.innerHTML = `<div class="${mobile ? "toolbar toolbar--dark" : "block__icons"}">
    <div class="block__logo block__logo--counter fn__flex-1"><span class="fn__ellipsis">${lang.preBlockRef}</span><span class="counter fn__flex-shrink fn__none"></span></div>
    <input type="search" spellcheck="false" class="b3-text-field search__label fn__none fn__size200" aria-label="${lang.search}" placeholder="${lang.searchPlaceholder}">
    ${icon("search", lang.search, "iconSearch")}<span class="fn__space"></span>
    ${icon("options", lang.more, "iconMore")}
    ${minimize ? '<span class="fn__space"></span>' + icon("min", lang.min, "iconMin") : ""}
</div>
<div class="fn__flex-1 b3-list b3-list--background"></div>`;
        this.list = element.lastElementChild as HTMLElement;
        this.input = element.querySelector("input");
        this.count = element.querySelector(".counter");
        const search = element.querySelector<HTMLButtonElement>('[data-type="search"]');
        const showSearch = bindPanelSearch(this.input, search, () => this.render(), mobile ?
            {activeClass: "toolbar__icon--active", updateLabel: false} : {});
        search.onclick = () => {
            /// #if MOBILE
            showMobileFilterInput(this.input, search);
            /// #else
            showSearch();
            /// #endif
        };
        const options = element.querySelector<HTMLButtonElement>('[data-type="options"]');
        options.onclick = event => {
            event.stopPropagation();
            this.options(options);
        };
        if (minimize) element.querySelector<HTMLButtonElement>('[data-type="min"]').onclick = minimize;
        element.addEventListener("preRefChanged", () => this.schedule(), {signal: this.signal.signal});
        this.observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) this.schedule();
        });
        this.observer.observe(element);
    }

    private schedule() {
        clearTimeout(this.timer);
        this.timer = window.setTimeout(() => this.refresh(), 180);
    }

    public async refresh(retry = true) {
        clearTimeout(this.timer);
        const revision = ++this.revision;
        if (this.signal.signal.aborted || !this.element.getClientRects().length || window.siyuan.isPublish) return;
        const response = await fetchSyncPost("/api/block/listPreBlockRefs", {}, undefined, false).catch((): undefined => undefined);
        if (this.signal.signal.aborted || revision !== this.revision) return;
        if (!response || response.code !== 0 || !Array.isArray(response.data)) {
            if (retry) {
                this.timer = window.setTimeout(() => this.refresh(false), 550);
                return;
            }
            this.rows.abort();
            this.groups = [];
            this.lastView = undefined;
            this.count.classList.add("fn__none");
            this.list.innerHTML = `<div class="b3-list--empty">${window.siyuan.languages.retry}</div>`;
            return;
        }
        this.groups = response.data;
        this.render(true);
    }

    private options(target: HTMLElement) {
        const lang = window.siyuan.languages;
        toggleMenu({
            target,
            build: (menu, session) => {
                menu.addItem({label: lang.groupMethod, icon: "iconList", type: "submenu",
                    submenu: [true, false].map(grouped => ({
                        label: grouped ? lang.preRefGroupByNotebook : lang.avFlatDisplay,
                        checked: this.grouped === grouped,
                        click: () => {
                            this.grouped = grouped;
                            this.render();
                        },
                    }))});
                menu.addItem({label: lang.sort, icon: "iconSort", type: "submenu",
                    submenu: (["refCountDESC", "fileNameNatASC", "fileNameNatDESC"] as const).map(sort => ({
                        label: lang[sort], checked: this.sort === sort,
                        click: () => {
                            this.sort = sort;
                            this.render();
                        },
                    }))});
                menu.addItem({type: "separator"});
                menu.addItem({label: lang.refresh, icon: "iconRefresh", click: () => this.refresh()});
                const rect = target.getBoundingClientRect();
                session.show(() => menu.popup({x: rect.left, y: rect.bottom, h: rect.height}));
            },
        });
    }

    private render(refresh = false) {
        const lang = window.siyuan.languages;
        const keyword = this.input.value.trim();
        const {sections, count} = getPreRefGroups(this.groups, window.siyuan.notebooks, keyword, this.sort, this.grouped);
        // 内核按组汇总，返回顺序不固定。只比较排好序的可见结果，避免索引刷新打断已打开的菜单。
        const view = JSON.stringify(sections);
        if (refresh && this.lastView === view) return;
        this.lastView = view;
        this.rows.abort();
        this.rows = new AbortController();
        this.count.textContent = String(count);
        this.count.classList.toggle("fn__none", count === 0);
        this.count.title = lang.preRefGroups.replace("${x}", String(count));
        const content = document.createDocumentFragment();
        for (const section of sections) {
            const items = document.createElement("div");
            if (this.grouped) {
                const header = document.createElement("button");
                header.className = "b3-list-item";
                header.innerHTML = `<span class="b3-list-item__toggle"><svg class="b3-list-item__arrow"><use xlink:href="#iconRight"></use></svg></span>
<span class="b3-list-item__text">${escape(section.name)}</span><span class="counter">${section.rows.length}</span>`;
                const expand = (open: boolean) => {
                    header.setAttribute("aria-expanded", String(open));
                    header.querySelector("svg").classList.toggle("b3-list-item__arrow--open", open);
                    items.classList.toggle("fn__none", !open);
                };
                expand(!!keyword || !this.folded.has(section.id));
                header.onclick = () => {
                    const open = items.classList.contains("fn__none");
                    if (open) this.folded.delete(section.id);
                    else this.folded.add(section.id);
                    expand(open);
                };
                content.appendChild(header);
            }
            items.classList.add(this.grouped ? "pre-ref-dock__group" : "pre-ref-dock__flat");
            for (const {group, notebook} of section.rows) {
                const row = document.createElement("button");
                row.className = "b3-list-item";
                row.innerHTML = `<span class="b3-list-item__text">${escape(group.value)}</span>
${this.grouped ? "" : '<span class="b3-list-item__meta fn__ellipsis">' + escape(notebook) + "</span>"}
<span class="counter">${group.count}</span>`;
                row.querySelector<HTMLElement>(".counter").title = lang.preRefCount.replace("${x}", String(group.count));
                bindPreRefGroup(this.app, row, group, this.rows.signal);
                items.appendChild(row);
            }
            content.appendChild(items);
        }
        if (count) this.list.replaceChildren(content);
        else this.list.innerHTML = `<div class="b3-list--empty">${lang.emptyContent}</div>`;
    }

    public destroy() {
        clearTimeout(this.timer);
        this.observer.disconnect();
        this.rows.abort();
        this.signal.abort();
        super.destroy();
    }
}
