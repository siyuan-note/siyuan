import {Constants} from "../constants";
import type {GlobalAttributeCatalogInput, GlobalAttributeFieldInput, GlobalAttributeTypeInput} from "../types/api";
import {fetchSyncPost} from "../util/fetch";

export type AttributeCatalog = GlobalAttributeCatalogInput;
export type AttributeField = GlobalAttributeFieldInput;
export type AttributeType = GlobalAttributeTypeInput;

export const attributeName = (field: AttributeField) => field.attribute || Constants.CUSTOM_SY_GLOBAL_PREFIX +
    (["text", "url", "mAsset"].includes(field.type) ? field.type.toLowerCase() + "-" : "") + field.id;
export const pinnedAttribute = (id: string) => Constants.CUSTOM_SY_GLOBAL_PREFIX + "pin-" + id;

export const getCatalog = async (blockID: string, box?: string): Promise<AttributeCatalog> => {
    const result = await fetchSyncPost("/api/attr/getGlobalAttributeCatalog", {blockID, box});
    if (result.code !== 0) {
        throw new Error(result.msg);
    }
    return result.data;
};

export const saveCatalog = async (blockID: string, catalog: AttributeCatalog, box?: string) => {
    const result = await fetchSyncPost("/api/attr/setGlobalAttributeCatalog", {blockID, catalog, box});
    if (result.code !== 0) {
        throw new Error(result.msg);
    }
    catalog.revision = result.data.revision;
};

export const inheritedFields = (catalog: AttributeCatalog, applied: string[]) => {
    const types = new Map(catalog.types.map(type => [type.id, type]));
    const fields = new Map<string, string[]>();
    const visited = new Set<string>();
    const visit = (id: string) => {
        const type = types.get(id);
        if (!type || visited.has(id)) {
            return;
        }
        visited.add(id);
        type.parents.forEach(visit);
        type.fields.forEach(field => {
            const sources = fields.get(field) || [];
            if (!sources.includes(id)) {
                sources.push(id);
            }
            fields.set(field, sources);
        });
    };
    applied.forEach(visit);
    return fields;
};
