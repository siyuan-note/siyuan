const digitsAttribute = "data-ordered-list-digits";
const listSelector = `.list[data-subtype="o"], [${digitsAttribute}]`;

// 仅统计本层序号，兼容自定义起始编号和不连续的导入数据。无需测量屏幕外的列表项。
const syncList = (list: Element) => {
    let digits = 0;
    if (list.getAttribute("data-subtype") === "o") {
        for (const item of list.children) {
            const marker = item.getAttribute("data-marker");
            if (marker) {
                digits = Math.max(digits, marker.length - 1);
            }
        }
    }
    if (!digits) {
        list.removeAttribute(digitsAttribute);
    } else if (list.getAttribute(digitsAttribute) !== String(digits)) {
        list.setAttribute(digitsAttribute, String(digits));
    }
};

export const syncOrderedListMarkers = (root: Element, records?: MutationRecord[]) => {
    const lists = new Set<Element>();
    const collect = (element: Element) => {
        if (element.matches(listSelector)) lists.add(element);
        element.querySelectorAll(listSelector).forEach(list => lists.add(list));
    };
    if (!records) {
        collect(root);
    } else {
        // 批量重排序号时每个列表只计算一次，编辑正文时不扫描所在列表。
        for (const record of records) {
            const target = record.target as Element;
            if (record.attributeName === "data-marker") {
                if (target.parentElement?.matches(listSelector)) lists.add(target.parentElement);
            } else if (record.type === "childList" || record.attributeName === "data-subtype") {
                if (target.matches(listSelector)) lists.add(target);
                record.addedNodes.forEach(node => {
                    if (node.nodeType === Node.ELEMENT_NODE) collect(node as Element);
                });
            }
        }
    }
    lists.forEach(syncList);
};
