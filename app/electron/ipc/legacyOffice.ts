import {readLegacyOfficeStreams} from "./compoundFile";

const metadata = ["\x01compobj", "\x05summaryinformation", "\x05documentsummaryinformation"];
const allowedStreams = new Map<string, ReadonlySet<string>>([
    [".doc", new Set([...metadata, "worddocument", "0table", "1table", "data"])],
    [".xls", new Set([...metadata, "workbook", "book"])],
    [".ppt", new Set([...metadata, "powerpoint document", "current user", "pictures"])],
]);

export const legacyOfficeExtensions: ReadonlySet<string> = new Set(allowedStreams.keys());

const isWordDocument = (streams: Map<string, Buffer>) => {
    const document = streams.get("worddocument");
    if (!document || document.length < 32 || document.readUInt16LE(0) !== 0xa5ec) {
        return false;
    }
    const flags = document.readUInt16LE(10);
    const table = streams.get(flags & 0x0200 ? "1table" : "0table");
    return (flags & 0x8101) === 0 && !!table?.length;
};

const workbookBOF = 0x0809;
const workbookEOF = 0x000a;
const ordinarySheetObjects = new Set([0, 1, 2, 3, 4, 5, 6, 0x19, 0x1e]);
const workbookBlockedRecords = new Set([0x002f, 0x00d3]); // FilePass、ObProj

const isExcelWorkbook = (streams: Map<string, Buffer>) => {
    const workbook = streams.get("workbook") ?? streams.get("book");
    if (!workbook || (streams.has("workbook") && streams.has("book")) ||
        workbook.length < 12 || workbook.readUInt16LE(0) !== workbookBOF || workbook.readUInt16LE(6) !== 5) {
        return false;
    }
    const biff = workbook.readUInt16LE(4);
    if (biff !== 0x0500 && biff !== 0x0600) {
        return false;
    }
    const sheets = new Map<number, number>();
    let depth = 0;
    let offset = 0;
    let sheetCount = 0;
    while (offset + 4 <= workbook.length) {
        const type = workbook.readUInt16LE(offset);
        const start = offset + 4;
        const length = workbook.readUInt16LE(offset + 2);
        if (start + length > workbook.length || workbookBlockedRecords.has(type)) {
            return false;
        }
        if (type === workbookBOF) {
            if (length < 8 || workbook.readUInt16LE(start) !== biff) {
                return false;
            }
            const substream = workbook.readUInt16LE(start + 2);
            if (offset !== 0 && substream !== 0x10 && substream !== 0x20) {
                return false;
            }
            if (offset !== 0 && depth === 0) {
                if (sheets.get(offset) !== substream) {
                    return false;
                }
                sheets.delete(offset);
                sheetCount++;
            }
            depth++;
        } else if (depth === 0) {
            break;
        } else if (type === workbookEOF) {
            if (length !== 0) {
                return false;
            }
            depth--;
        } else if (type === 0x0085) { // BoundSheet
            if (length < 7 || workbook[start + 5] !== 0 && workbook[start + 5] !== 2) {
                return false;
            }
            const sheetOffset = workbook.readUInt32LE(start);
            if (sheetOffset <= offset || sheets.has(sheetOffset)) {
                return false;
            }
            sheets.set(sheetOffset, workbook[start + 5] === 0 ? 0x10 : 0x20);
        } else if (type === 0x01ae) { // SupBook
            if (length !== 4 || workbook.readUInt16LE(start + 2) !== 0x0401) {
                return false;
            }
        } else if (type === 0x005d) { // Obj
            if (biff !== 0x0600 || length < 22 || workbook.readUInt16LE(start) !== 0x0015 ||
                !ordinarySheetObjects.has(workbook.readUInt16LE(start + 4))) {
                return false;
            }
        }
        offset = start + length;
    }
    return depth === 0 && sheetCount > 0 && sheets.size === 0 && workbook.subarray(offset).every(byte => byte === 0);
};

const blockedPptRecords = new Set([0x0fc3, 0x0fcc, 0x0fcd, 0x0fce, 0x0fd1, 0x0ffb, 0x1011, 0x2f14]);

const isPowerPointPresentation = (streams: Map<string, Buffer>) => {
    const document = streams.get("powerpoint document");
    const currentUser = streams.get("current user");
    if (!document || !currentUser || currentUser.length < 28 || currentUser.readUInt16LE(2) !== 0x0ff6 ||
        currentUser.readUInt32LE(12) !== 0xe391c05f) {
        return false;
    }
    const currentEdit = currentUser.readUInt32LE(16);
    let sawCurrentEdit = false;
    let sawDocument = false;
    // 宏、嵌入对象和控件也可存在于演示文稿流内的记录中。
    const limits = [document.length];
    for (let offset = 0; limits.length;) {
        const limit = limits[limits.length - 1];
        if (offset === limit) {
            limits.pop();
            continue;
        }
        if (offset + 8 > limit || limits.length > 32) {
            return false;
        }
        const type = document.readUInt16LE(offset + 2);
        const start = offset + 8;
        const end = start + document.readUInt32LE(offset + 4);
        const container = (document[offset] & 0x0f) === 0x0f;
        if (end > limit || blockedPptRecords.has(type)) {
            return false;
        }
        if ((type === 0x03ff && !container) ||
            (type === 0x0400 && (container || end - start !== 12 || document.readUInt32LE(start + 4) !== 0))) {
            return false;
        }
        if (limits.length === 1) {
            sawCurrentEdit ||= offset === currentEdit && type === 0x0ff5 && !container && end - start === 28;
            sawDocument ||= type === 0x03e8 && container && start < end;
        }
        if (container) {
            limits.push(end);
        }
        offset = container ? start : end;
    }
    return sawDocument && sawCurrentEdit;
};

export const matchesLegacyOfficeFormat = (content: Buffer, ext: string) => {
    const names = allowedStreams.get(ext);
    if (!names) {
        return false;
    }
    const streams = readLegacyOfficeStreams(content, names, ext === ".doc" ? "objectpool" : undefined);
    if (!streams) {
        return false;
    }
    switch (ext) {
        case ".doc":
            return isWordDocument(streams);
        case ".xls":
            return isExcelWorkbook(streams);
        case ".ppt":
            return isPowerPointPresentation(streams);
        default:
            return false;
    }
};
