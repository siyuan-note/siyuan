import {Constants} from "../../../constants";
import {setStorageVal} from "../../util/compatibility";
import {getListMindmapNodeShape, LIST_MINDMAP_PALETTES} from "./appearance";
import {LIST_MINDMAP_CONNECTOR_STYLES} from "./connectors";
import type {ListMindmapConnectorStyle} from "./connectors";

export const LIST_MINDMAP_DEFAULT_CONNECTOR_STYLE_KEY = "siyuan-list-mindmap-default-connector-style";

export const getDefaultListMindmapConnectorStyle = (): ListMindmapConnectorStyle => {
    const value = window.siyuan?.storage?.[LIST_MINDMAP_DEFAULT_CONNECTOR_STYLE_KEY];
    return LIST_MINDMAP_CONNECTOR_STYLES.includes(value) ? value : "bezier";
};

export const setDefaultListMindmapConnectorStyle = (style: ListMindmapConnectorStyle) => {
    if (window.siyuan.config.readonly || window.siyuan.isPublish ||
        !LIST_MINDMAP_CONNECTOR_STYLES.includes(style) || getDefaultListMindmapConnectorStyle() === style) {
        return;
    }
    window.siyuan.storage[LIST_MINDMAP_DEFAULT_CONNECTOR_STYLE_KEY] = style;
    setStorageVal(LIST_MINDMAP_DEFAULT_CONNECTOR_STYLE_KEY, style);
};

export const getDefaultListMindmapNodeShape = () =>
    getListMindmapNodeShape(window.siyuan.config.editor?.mindmapDefaultNodeShape);

export const getLastListMindmapTheme = () => {
    const id = window.siyuan?.storage?.[Constants.LOCAL_MINDMAP_LAST_THEME];
    return LIST_MINDMAP_PALETTES.find(preset => preset.id === id);
};

export const rememberListMindmapTheme = (id: string) => {
    const key = Constants.LOCAL_MINDMAP_LAST_THEME;
    if (window.siyuan.config.readonly || window.siyuan.isPublish || window.siyuan.storage[key] === id ||
        (id !== "default" && !LIST_MINDMAP_PALETTES.some(preset => preset.id === id))) {
        return;
    }
    window.siyuan.storage[key] = id;
    setStorageVal(key, id);
};
