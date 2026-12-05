import assert from "node:assert/strict";
import {test} from "node:test";
import {matchesLegacyOfficeFormat} from "./legacyOffice";

const endOfChain = 0xfffffffe;
const noStream = 0xffffffff;

const compoundFile = (entries: Record<string, Buffer | null>) => {
    const file = Buffer.alloc(5 * 512);
    const fat = file.subarray(512, 1024).fill(0xff);
    const directory = file.subarray(1024, 1536);
    const miniFat = file.subarray(1536, 2048).fill(0xff);
    const miniStream = file.subarray(2048);
    file.writeBigUInt64LE(0xe11ab1a1e011cfd0n);
    for (const [offset, value] of [[24, 0x003e], [26, 3], [28, 0xfffe], [30, 9], [32, 6]]) {
        file.writeUInt16LE(value, offset);
    }
    for (const [offset, value] of [[44, 1], [48, 1], [56, 4096], [60, 2], [64, 1], [68, endOfChain], [76, 0]]) {
        file.writeUInt32LE(value, offset);
    }
    file.fill(0xff, 80, 512);
    fat.writeUInt32LE(0xfffffffd);
    for (const id of [1, 2, 3]) {
        fat.writeUInt32LE(endOfChain, id * 4);
    }

    const writeEntry = (id: number, name: string, type: number, next: number, child: number, sector: number, size: number) => {
        const entry = directory.subarray(id * 128, (id + 1) * 128);
        entry.write(name, "utf16le");
        entry.writeUInt16LE((name.length + 1) * 2, 64);
        entry[66] = type;
        entry[67] = 1;
        entry.writeUInt32LE(noStream, 68);
        entry.writeUInt32LE(next, 72);
        entry.writeUInt32LE(child, 76);
        entry.writeUInt32LE(sector, 116);
        entry.writeUInt32LE(size, 120);
    };
    let nextMiniSector = 0;
    const namedEntries = Object.entries(entries).sort(([a], [b]) => a.length - b.length || a.localeCompare(b));
    namedEntries.forEach(([name, data], index) => {
        const next = index + 1 < namedEntries.length ? index + 2 : noStream;
        if (!data) {
            writeEntry(index + 1, name, 1, next, noStream, 0, 0);
            return;
        }
        const count = Math.ceil(data.length / 64);
        data.copy(miniStream, nextMiniSector * 64);
        writeEntry(index + 1, name, 2, next, noStream, nextMiniSector, data.length);
        for (let id = nextMiniSector; id < nextMiniSector + count; id++) {
            miniFat.writeUInt32LE(id + 1 === nextMiniSector + count ? endOfChain : id + 1, id * 4);
        }
        nextMiniSector += count;
    });
    writeEntry(0, "Root Entry", 5, noStream, 1, 3, nextMiniSector * 64);
    return file;
};

const biffRecord = (type: number, data = Buffer.alloc(0)) => {
    const record = Buffer.alloc(4);
    record.writeUInt16LE(type);
    record.writeUInt16LE(data.length, 2);
    return Buffer.concat([record, data]);
};

const workbook = (sheetType = 0) => {
    const globals = biffRecord(0x0809, Buffer.from("0006050000000000", "hex"));
    const sheet = Buffer.from("000000000000010041", "hex");
    sheet[5] = sheetType;
    const end = biffRecord(0x000a);
    sheet.writeUInt32LE(globals.length + 4 + sheet.length + end.length);
    return Buffer.concat([
        globals, biffRecord(0x0085, sheet), end, biffRecord(0x0809, Buffer.from("0006100000000000", "hex")), end,
    ]);
};

const pptRecord = (type: number, data: Buffer, version = 0) => {
    const record = Buffer.alloc(8);
    record.writeUInt16LE(version);
    record.writeUInt16LE(type, 2);
    record.writeUInt32LE(data.length, 4);
    return Buffer.concat([record, data]);
};

const presentation = (hasMacros = false) => {
    const vba = Buffer.alloc(12);
    vba.writeUInt32LE(Number(hasMacros), 4);
    vba.writeUInt32LE(2, 8);
    const document = pptRecord(0x03e8, pptRecord(0x03ff, pptRecord(0x0400, vba, 2), 15), 15);
    const currentUser = Buffer.alloc(20);
    currentUser.writeUInt32LE(20);
    currentUser.writeUInt32LE(0xe391c05f, 4);
    currentUser.writeUInt32LE(document.length, 8);
    return compoundFile({
        "PowerPoint Document": Buffer.concat([document, pptRecord(0x0ff5, Buffer.alloc(28))]),
        "Current User": pptRecord(0x0ff6, currentUser),
    });
};

test("recognizes ordinary legacy Word, Excel and PowerPoint files", () => {
    const word = Buffer.alloc(32);
    word.writeUInt16LE(0xa5ec);
    word.writeUInt16LE(0x0200, 10);
    assert.equal(matchesLegacyOfficeFormat(compoundFile({WordDocument: word, "1Table": Buffer.of(1), ObjectPool: null}), ".doc"), true);
    assert.equal(matchesLegacyOfficeFormat(compoundFile({Workbook: workbook()}), ".xls"), true);
    assert.equal(matchesLegacyOfficeFormat(presentation(), ".ppt"), true);
});

test("keeps confirmation for malformed, mismatched and active legacy Office files", () => {
    const word = Buffer.alloc(32);
    word.writeUInt16LE(0xa5ec);
    assert.equal(matchesLegacyOfficeFormat(compoundFile({WordDocument: word, "0Table": Buffer.of(1), Macros: null}), ".doc"), false);
    word.writeUInt16LE(0x0100, 10);
    assert.equal(matchesLegacyOfficeFormat(compoundFile({WordDocument: word, "0Table": Buffer.of(1)}), ".doc"), false);
    assert.equal(matchesLegacyOfficeFormat(compoundFile({Workbook: workbook(1)}), ".xls"), false);
    assert.equal(matchesLegacyOfficeFormat(compoundFile({Workbook: workbook()}), ".doc"), false);
    assert.equal(matchesLegacyOfficeFormat(presentation(true), ".ppt"), false);
    const cyclic = compoundFile({Workbook: workbook()});
    cyclic.writeUInt32LE(1, 512 + 4);
    assert.equal(matchesLegacyOfficeFormat(cyclic, ".xls"), false);
    assert.equal(matchesLegacyOfficeFormat(presentation().subarray(0, 1535), ".ppt"), false);
});
