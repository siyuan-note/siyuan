const endOfChain = 0xfffffffe;
const freeSector = 0xffffffff;
const fatSector = 0xfffffffd;
const difatSector = 0xfffffffc;

type SectorReader = (sector: number) => Buffer | undefined;

const readChain = (start: number, table: Buffer, readSector: SectorReader, used: Set<number>, count?: number) => {
    const sectors: Buffer[] = [];
    for (let id = start; id !== endOfChain; id = table.readUInt32LE(id * 4)) {
        if (id >= table.length / 4 || used.has(id) || sectors.length === count) {
            return;
        }
        const sector = readSector(id);
        if (!sector) {
            return;
        }
        used.add(id);
        sectors.push(sector);
    }
    if (count === undefined || sectors.length === count) {
        return Buffer.concat(sectors);
    }
};

// 旧版 Office 的复合文件采用 FAT 和 Mini FAT 保存目录和流。
export const readLegacyOfficeStreams = (content: Buffer, allowedNames: ReadonlySet<string>, emptyStorage?: string) => {
    if (content.length < 1536 || content.readBigUInt64LE(0) !== 0xe11ab1a1e011cfd0n ||
        content.readUInt16LE(28) !== 0xfffe || content.readUInt16LE(32) !== 6 || content.readUInt32LE(56) !== 4096) {
        return;
    }
    const version = content.readUInt16LE(26);
    const sectorSize = version === 3 ? 512 : 4096;
    if ((version !== 3 && version !== 4) || 2 ** content.readUInt16LE(30) !== sectorSize ||
        content.length < 3 * sectorSize || content.length % sectorSize !== 0) {
        return;
    }
    const sectorCount = content.length / sectorSize - 1;
    const sectorContents = (id: number) => content.subarray((id + 1) * sectorSize, (id + 2) * sectorSize);
    const readSector: SectorReader = id => id < sectorCount ? sectorContents(id) : undefined;
    const fatIds: number[] = [];
    const usedSectors = new Set<number>();
    const readFatIds = (data: Buffer) => {
        for (let offset = 0; offset < data.length; offset += 4) {
            const id = data.readUInt32LE(offset);
            if (id === freeSector) {
                continue;
            }
            if (id >= sectorCount || usedSectors.has(id)) {
                return false;
            }
            usedSectors.add(id);
            fatIds.push(id);
        }
        return true;
    };
    if (!readFatIds(content.subarray(76, 512))) {
        return;
    }
    const difatIds: number[] = [];
    const difatCount = content.readUInt32LE(72);
    let difatId = content.readUInt32LE(68);
    if (difatCount === 0 && difatId === freeSector) {
        difatId = endOfChain;
    }
    for (let index = 0; index < difatCount; index++) {
        const sector = readSector(difatId);
        if (!sector || usedSectors.has(difatId)) {
            return;
        }
        usedSectors.add(difatId);
        difatIds.push(difatId);
        if (!readFatIds(sector.subarray(0, -4))) {
            return;
        }
        difatId = sector.readUInt32LE(sectorSize - 4);
    }
    if (difatId !== endOfChain || fatIds.length !== content.readUInt32LE(44) || !fatIds.length) {
        return;
    }
    const fat = Buffer.concat(fatIds.map(sectorContents));
    if (fat.length / 4 < sectorCount || fatIds.some(id => fat.readUInt32LE(id * 4) !== fatSector) ||
        difatIds.some(id => fat.readUInt32LE(id * 4) !== difatSector)) {
        return;
    }
    const directory = readChain(content.readUInt32LE(48), fat, readSector, usedSectors,
        version === 4 ? content.readUInt32LE(40) : undefined);
    if (!directory?.length || directory[66] !== 5) {
        return;
    }
    const miniFatCount = content.readUInt32LE(64);
    const miniFatStart = content.readUInt32LE(60);
    const miniFat = readChain(miniFatCount === 0 && miniFatStart === freeSector ? endOfChain : miniFatStart,
        fat, readSector, usedSectors, miniFatCount);
    const miniStreamSize = directory.readUInt32LE(120);
    if (!miniFat || miniStreamSize > content.length || miniStreamSize % 64 !== 0 ||
        (version === 4 && directory.readUInt32LE(124) !== 0)) {
        return;
    }
    const miniStreamStart = directory.readUInt32LE(116);
    const miniStream = readChain(!miniStreamSize && miniStreamStart === freeSector ? endOfChain : miniStreamStart,
        fat, readSector, usedSectors, Math.ceil(miniStreamSize / sectorSize));
    if (!miniStream) {
        return;
    }
    const readMiniSector: SectorReader = id => id < miniStreamSize / 64 ?
        miniStream.subarray(id * 64, (id + 1) * 64) : undefined;
    const usedMiniSectors = new Set<number>();
    const streams = new Map<string, Buffer>();
    const usedEntries = new Set<number>([0]);
    const entries = [directory.readUInt32LE(76)];
    while (entries.length) {
        const id = entries.pop();
        if (id === undefined || id === freeSector) {
            continue;
        }
        const offset = id * 128;
        if (offset >= directory.length || usedEntries.has(id)) {
            return;
        }
        usedEntries.add(id);
        const entry = directory.subarray(offset, offset + 128);
        const nameSize = entry.readUInt16LE(64);
        if (entry.readUInt32LE(76) !== freeSector || nameSize < 4 || nameSize > 64 ||
            nameSize % 2 !== 0 || entry.readUInt16LE(nameSize - 2) !== 0) {
            return;
        }
        const name = entry.toString("utf16le", 0, nameSize - 2).toLowerCase();
        entries.push(entry.readUInt32LE(68), entry.readUInt32LE(72));
        // 普通 Word 文件可以带有空的 ObjectPool，其他子存储交给确认流程。
        if (entry[66] === 1 && name === emptyStorage && !streams.has(name)) {
            streams.set(name, Buffer.alloc(0));
            continue;
        }
        if (entry[66] !== 2) {
            return;
        }
        const size = entry.readUInt32LE(120);
        if (!allowedNames.has(name) || streams.has(name) || size > content.length ||
            (version === 4 && entry.readUInt32LE(124) !== 0)) {
            return;
        }
        const start = entry.readUInt32LE(116);
        const data = size === 0 && (start === endOfChain || start === freeSector) ? Buffer.alloc(0) :
            size >= 4096 ? readChain(start, fat, readSector, usedSectors, Math.ceil(size / sectorSize)) :
                readChain(start, miniFat, readMiniSector, usedMiniSectors, Math.ceil(size / 64));
        if (!data) {
            return;
        }
        streams.set(name, data.subarray(0, size));
    }
    for (let offset = 128; offset < directory.length; offset += 128) {
        if (directory[offset + 66] !== 0 && !usedEntries.has(offset / 128)) {
            return;
        }
    }
    return streams;
};
