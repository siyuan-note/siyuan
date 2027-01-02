import {constants} from "node:fs";
import {lstat, open, readFile, realpath, statfs} from "node:fs/promises";
import type {FileHandle} from "node:fs/promises";
import * as path from "node:path";
import type {Readable} from "node:stream";
import {legacyOfficeExtensions, matchesLegacyOfficeFormat} from "./legacyOffice";

const officeMainPart = new Map([
    [".docx", ["word/document.xml", "wordprocessingml.document"]],
    [".xlsx", ["xl/workbook.xml", "spreadsheetml.sheet"]],
    [".pptx", ["ppt/presentation.xml", "presentationml.presentation"]],
]);

const markdownExtensions = new Set([".md", ".markdown"]);
const textExtensions = new Set([
    ".txt", ".log", ".json", ".jsonl", ".ndjson", ".srt", ".vtt", ...markdownExtensions,
    ".c", ".h", ".cc", ".cpp", ".cxx", ".c++", ".hh", ".hpp", ".hxx", ".h++",
    ".go", ".rs", ".java", ".cs",
]);
const jpegExtensions = new Set([".jpg", ".jpeg", ".jpe", ".jfif", ".pjp", ".pjpeg"]);
const extensionMatches = new Map<string, (header: Buffer) => boolean>([
    ...Array.from(jpegExtensions, (ext): [string, (header: Buffer) => boolean] =>
        [ext, header => header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))]),
    [".png", header => isPNG(header)],
    [".apng", header => isPNG(header)],
    [".pdf", header => /^%PDF-[12]\.[0-9](?:\r|\n)/.test(header.toString("latin1"))],
    [".gif", header => /^(GIF87a|GIF89a)/.test(header.toString("latin1"))],
    [".webp", header => isRIFF(header, "WEBP")],
    [".bmp", header => startsWith(header, "BM") && header.length >= 26 && header.readUInt32LE(10) >= 14],
    [".ico", header => header.length >= 22 && header.readUInt32LE(0) === 0x00010000 && header.readUInt16LE(4) > 0],
    [".tif", header => isTIFF(header)],
    [".tiff", header => isTIFF(header)],
    [".jp2", header => header.subarray(0, 12).equals(Buffer.from("0000000c6a5020200d0a870a", "hex"))],
    [".j2c", header => isJPEG2000Codestream(header)],
    [".j2k", header => isJPEG2000Codestream(header)],
    [".jxl", header => isJPEGXL(header)],
    [".qoi", header => isQOI(header)],
    [".avif", header => hasBMFFBrand(header, ["avif", "avis"])],
    [".heic", header => hasBMFFBrand(header, ["heic", "heix", "hevc", "hevx"])],
    [".heif", header => hasBMFFBrand(header, ["heic", "heix", "hevc", "hevx", "mif1", "msf1"])],
    [".wav", header => isRIFF(header, "WAVE")],
    [".avi", header => isRIFF(header, "AVI ")],
    [".flac", header => startsWith(header, "fLaC")],
    [".aif", header => isAIFF(header)],
    [".aiff", header => isAIFF(header)],
    [".aifc", header => startsWith(header, "FORM") && startsWith(header.subarray(8), "AIFC")],
    [".au", header => isSunAudio(header)],
    [".snd", header => isSunAudio(header)],
    [".caf", header => startsWith(header, "caff\0\x01") && startsWith(header.subarray(8), "desc")],
    [".mp3", header => isMP3(header)],
    [".aac", header => header.length >= 7 && header[0] === 0xff && (header[1] & 0xf6) === 0xf0],
    [".m4a", header => hasBMFFBrand(header, ["M4A ", "isom", "mp42"])],
    [".m4b", header => hasBMFFBrand(header, ["M4B "])],
    [".mp4", header => hasBMFFBrand(header, mp4Brands)],
    [".m4v", header => hasBMFFBrand(header, ["M4V ", ...mp4Brands])],
    [".mpeg", header => isMPEGVideo(header)],
    [".mpg", header => isMPEGVideo(header)],
    [".mov", header => hasBMFFBrand(header, ["qt  "])],
    [".3gp", header => hasBMFFBrand(header, ["3gp4", "3gp5", "3gp6", "3gp7", "3gp8", "3gp9"])],
    [".3g2", header => hasBMFFBrand(header, ["3g2a", "3g2b", "3g2c"])],
    [".ogg", header => isOggAudio(header)],
    [".oga", header => isOggAudio(header)],
    [".opus", header => isOgg(header) && header.includes("OpusHead", 27)],
    [".spx", header => isOgg(header) && header[26] > 0 && startsWith(header.subarray(27 + header[26]), "Speex   ")],
    [".ogv", header => isOgg(header) && header.includes(Buffer.from("\x80theora", "latin1"), 27)],
    [".webm", header => hasEBMLDocType(header, "webm")],
    [".weba", header => hasEBMLDocType(header, "webm")],
    [".mkv", header => hasEBMLDocType(header, "matroska")],
    [".mka", header => hasEBMLDocType(header, "matroska")],
]);

const startsWith = (header: Buffer, signature: string) =>
    header.subarray(0, signature.length).equals(Buffer.from(signature, "latin1"));

const isPNG = (header: Buffer) => header.length >= 24 &&
    header.subarray(0, 16).equals(Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));

const isRIFF = (header: Buffer, kind: string) => startsWith(header, "RIFF") &&
    startsWith(header.subarray(8), kind);

const isAIFF = (header: Buffer) => startsWith(header, "FORM") &&
    (startsWith(header.subarray(8), "AIFF") || startsWith(header.subarray(8), "AIFC"));

const isTIFF = (header: Buffer) => header.length >= 8 &&
    (startsWith(header, "II*\0") || startsWith(header, "MM\0*"));

const isJPEG2000Codestream = (header: Buffer) => header.length >= 45 &&
    startsWith(header, "\xff\x4f\xff\x51") && header.readUInt16BE(4) >= 41;

const isJPEGXL = (header: Buffer) => header.length >= 4 &&
    (startsWith(header, "\xff\x0a") || startsWith(header, "\0\0\0\x0cJXL \r\n\x87\n"));

const isQOI = (header: Buffer) => header.length >= 22 && startsWith(header, "qoif") &&
    header.readUInt32BE(4) > 0 && header.readUInt32BE(8) > 0 &&
    (header[12] === 3 || header[12] === 4) && header[13] <= 1;

const isSunAudio = (header: Buffer) => header.length >= 24 && startsWith(header, ".snd") &&
    header.readUInt32BE(4) >= 24 && header.readUInt32BE(16) > 0 && header.readUInt32BE(20) > 0;

const mp4Brands = ["isom", "iso2", "iso5", "iso6", "mp41", "mp42", "avc1"];

const isMPEGVideo = (header: Buffer) => header.length >= 12 &&
    (startsWith(header, "\0\0\x01\xba") || startsWith(header, "\0\0\x01\xb3"));

const hasBMFFBrand = (header: Buffer, allowed: readonly string[]) => {
    if (header.length < 16 || !startsWith(header.subarray(4), "ftyp")) {
        return false;
    }
    const boxSize = header.readUInt32BE(0);
    if (boxSize < 16 || boxSize > header.length || boxSize % 4 !== 0) {
        return false;
    }
    if (allowed.includes(header.toString("latin1", 8, 12))) {
        return true;
    }
    for (let offset = 16; offset < boxSize; offset += 4) {
        if (allowed.includes(header.toString("latin1", offset, offset + 4))) {
            return true;
        }
    }
    return false;
};

const isMP3 = (header: Buffer) => header.length >= 10 &&
    ((startsWith(header, "ID3") && header[3] >= 2 && header[3] <= 4 &&
        header.subarray(6, 10).every(byte => byte < 0x80)) ||
        (header[0] === 0xff && (header[1] & 0xe6) === 0xe2 && (header[2] & 0xf0) !== 0xf0));

const isOgg = (header: Buffer) => header.length > 27 && startsWith(header, "OggS") && header[4] === 0;

const isOggAudio = (header: Buffer) => isOgg(header) && (header.includes("OpusHead", 27) ||
    header.includes(Buffer.from("\x01vorbis", "latin1"), 27) || header.includes("fLaC", 27));

const hasEBMLDocType = (header: Buffer, kind: string) => startsWith(header, "\x1a\x45\xdf\xa3") &&
    header.subarray(5, 128).includes(Buffer.from("\x42\x82" + String.fromCharCode(0x80 | kind.length) + kind, "latin1"));

const matchesTextFormat = (content: Buffer, ext: string) => {
    let encoding = "utf-8";
    if (startsWith(content, "\xff\xfe")) {
        encoding = "utf-16le";
    } else if (startsWith(content, "\xfe\xff")) {
        encoding = "utf-16be";
    }
    const text = new TextDecoder(encoding, {fatal: true}).decode(content);
    // eslint-disable-next-line no-control-regex -- 排除纯文本中不接受的控制字符。
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) ||
        /^(?:#!|\[(?:Desktop Entry|InternetShortcut)\])/i.test(text.trimStart())) {
        return false;
    }
    if (ext === ".json") {
        JSON.parse(text);
        return true;
    }
    if (ext === ".jsonl" || ext === ".ndjson") {
        const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
        for (const line of lines) {
            JSON.parse(line);
        }
        return true;
    }
    if (ext === ".vtt") {
        return /^WEBVTT(?:[ \t][^\r\n]*)?(?:\r\n?|\n|$)/.test(text);
    }
    if (ext === ".srt") {
        return /^\d+[ \t]*\r?\n\d{2,}:\d{2}:\d{2},\d{3}[ \t]+-->[ \t]+\d{2,}:\d{2}:\d{2},\d{3}(?=[ \t\r\n]|$)/
            .test(text.trimStart());
    }
    if (markdownExtensions.has(ext)) {
        return !/<(?:\/?[a-z][\w:-]*(?=[\s>]|\/>)|[!?])/i.test(text);
    }
    return !text.trimStart().startsWith("<");
};

const officeFileLimit = 32 * 1024 * 1024;
const officeManifestLimit = 128 * 1024;

type ZipEntry = {
    path: string;
    uncompressedSize: number;
    stream: () => Readable;
};

const getZipTailSize = (content: Buffer) => {
    const recordSize = 22;
    const earliestOffset = Math.max(0, content.length - recordSize - 0xffff);
    let tailSize: number | undefined;
    for (let offset = content.length - recordSize; offset >= earliestOffset; offset--) {
        if (content.readUInt32LE(offset) !== 0x06054b50 ||
            content.readUInt16LE(offset + 20) !== content.length - offset - recordSize) {
            continue;
        }
        if (tailSize !== undefined) {
            return;
        }
        tailSize = content.length - offset;
    }
    return tailSize;
};

const matchesOfficeFormat = async (file: FileHandle, size: number, ext: string) => {
    const officePart = officeMainPart.get(ext);
    if (!officePart || size < 22 || size > officeFileLimit) {
        return false;
    }
    const content = Buffer.alloc(size);
    const {bytesRead} = await file.read(content, 0, size, 0);
    if (bytesRead !== size || !startsWith(content, "PK\x03\x04")) {
        return false;
    }
    const tailSize = getZipTailSize(content);
    if (!tailSize) {
        return false;
    }
    const unzipper = require("unzipper") as {
        Open: {buffer: (content: Buffer, options: {tailSize: number}) => Promise<{files: ZipEntry[]}>};
    };
    const {files} = await unzipper.Open.buffer(content, {tailSize});
    if (files.some(entry => /(?:vbaProject|activeX|embeddings)/i.test(entry.path))) {
        return false;
    }
    const [part, type] = officePart;
    const manifests = files.filter(entry => entry.path === "[Content_Types].xml");
    if (manifests.length !== 1 || files.filter(entry => entry.path === part).length !== 1 ||
        manifests[0].uncompressedSize > officeManifestLimit) {
        return false;
    }
    const contentTypeStream = manifests[0].stream();
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of contentTypeStream) {
        length += chunk.length;
        if (length > officeManifestLimit) {
            return false;
        }
        chunks.push(chunk);
    }
    const manifest = new TextDecoder("utf-8", {fatal: true}).decode(Buffer.concat(chunks, length));
    if (/<!|macroEnabled|vbaProject|activeX|oleObject/i.test(manifest)) {
        return false;
    }
    return Array.from(manifest.matchAll(/<(?:[\w.-]+:)?Override\s+[^<>]*>/g)).some(([tag]) => {
        const attributes = new Map<string, string>();
        for (const [, name, doubleQuoted, singleQuoted] of tag.matchAll(/\s+([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
            if (attributes.has(name)) {
                return false;
            }
            attributes.set(name, doubleQuoted ?? singleQuoted);
        }
        return attributes.get("PartName") === "/" + part &&
            attributes.get("ContentType") === "application/vnd.openxmlformats-officedocument." + type + ".main+xml";
    });
};

const matchesDocumentFormat = async (file: FileHandle, size: number, ext: string) => {
    if (officeMainPart.has(ext)) {
        return matchesOfficeFormat(file, size, ext);
    }
    if (legacyOfficeExtensions.has(ext)) {
        if (size > officeFileLimit) {
            return false;
        }
        const content = Buffer.alloc(size);
        const {bytesRead} = await file.read(content, 0, size, 0);
        return bytesRead === size && matchesLegacyOfficeFormat(content, ext);
    }
    if (textExtensions.has(ext)) {
        if (size > 1024 * 1024) {
            return false;
        }
        const content = Buffer.alloc(size);
        const {bytesRead} = await file.read(content, 0, size, 0);
        return bytesRead === size && matchesTextFormat(content, ext);
    }
    const content = Buffer.alloc(Math.min(size, 4096));
    const {bytesRead} = await file.read(content, 0, content.length, 0);
    return extensionMatches.get(ext)?.(content.subarray(0, bytesRead)) === true;
};

const isComparableLocalPath = (filePath: string) => path.isAbsolute(filePath) &&
    (process.platform === "win32" ? /^[a-z]:[\\/]/i.test(filePath) && !filePath.slice(2).includes(":") :
        !filePath.startsWith("//"));

// macOS 可将带扩展名的目录作为应用或文稿包打开。挂载的共享卷和无法判断的文件系统仍需确认。
const isPlainDirectory = async (resolvedPath: string) => {
    if (process.platform === "darwin") {
        if (path.extname(resolvedPath) || /^\/(?:Volumes|Network)(?:\/|$)/i.test(resolvedPath)) {
            return false;
        }
        try {
            await lstat(path.join(resolvedPath, "Contents", "Info.plist"));
            return false;
        } catch (error) {
            return (error as NodeJS.ErrnoException).code === "ENOENT";
        }
    }
    if (process.platform === "linux") {
        // ext、XFS、Btrfs、tmpfs、overlayfs、F2FS 和 ZFS。
        const {type} = await statfs(resolvedPath);
        return [0xef53, 0x58465342, 0x9123683e, 0x01021994, 0x794c7630, 0xf2f52010, 0x2fc12fc1].includes(type >>> 0);
    }
    return process.platform === "win32" && !/\.\{[^}]+\}$/.test(resolvedPath);
};

export const getLocalPathToOpen = async (filePath: string, workspaceDir: string): Promise<string | undefined> => {
    if (!isComparableLocalPath(filePath)) {
        return;
    }
    try {
        const config: {editor?: {localFileOpenConfirmation?: unknown}} =
            JSON.parse(await readFile(path.join(workspaceDir, "conf", "conf.json"), "utf8"));
        if (config.editor?.localFileOpenConfirmation !== "risky-or-unknown") {
            return;
        }
        const resolvedPath = await realpath(filePath);
        const ext = path.extname(filePath).toLowerCase();
        if (!isComparableLocalPath(resolvedPath) || path.extname(resolvedPath).toLowerCase() !== ext) {
            return;
        }
        const target = await lstat(resolvedPath);
        if (target.isDirectory()) {
            const original = await lstat(path.resolve(filePath));
            if (original.isDirectory() && original.dev === target.dev && original.ino === target.ino &&
                await isPlainDirectory(resolvedPath)) {
                return resolvedPath;
            }
            return;
        }
        if (!target.isFile() ||
            (!extensionMatches.has(ext) && !officeMainPart.has(ext) && !legacyOfficeExtensions.has(ext) && !textExtensions.has(ext))) {
            return;
        }
        const flags = constants.O_RDONLY | (process.platform === "win32" ? 0 : constants.O_NONBLOCK);
        const file = await open(resolvedPath, flags);
        try {
            const before = await file.stat();
            if (!before.isFile() || (process.platform !== "win32" && (before.mode & 0o111) !== 0) ||
                (before.size !== 0 && !(await matchesDocumentFormat(file, before.size, ext)))) {
                return;
            }
            const after = await lstat(resolvedPath);
            if (after.isFile() && before.dev === after.dev && before.ino === after.ino &&
                before.size === after.size && before.mode === after.mode && before.mtimeMs === after.mtimeMs &&
                before.ctimeMs === after.ctimeMs) {
                return resolvedPath;
            }
        } finally {
            await file.close();
        }
    } catch {
        // 读取配置、文件或格式失败时由系统打开确认框处理。
        return;
    }
};
