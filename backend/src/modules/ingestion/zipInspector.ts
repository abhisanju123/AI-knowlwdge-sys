/**
 * Minimal, dependency-free ZIP central-directory reader. DOCX files are ZIP archives, and
 * the parser library would inflate every entry it touches; we therefore inspect the
 * *declared* sizes first and refuse archives that look like decompression bombs.
 */
export interface ZipEntry {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
}

export class InvalidZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidZipError';
  }
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const EOCD_MIN_SIZE = 22;
const MAX_COMMENT_SIZE = 0xffff;
const CENTRAL_HEADER_SIZE = 46;

export function readZipEntries(buffer: Buffer): ZipEntry[] {
  if (buffer.length < EOCD_MIN_SIZE)
    throw new InvalidZipError('File is too small to be a ZIP archive');

  // The end-of-central-directory record sits at the end, followed by an optional comment.
  let eocd = -1;
  const lowest = Math.max(0, buffer.length - EOCD_MIN_SIZE - MAX_COMMENT_SIZE);
  for (let i = buffer.length - EOCD_MIN_SIZE; i >= lowest; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new InvalidZipError('ZIP end-of-directory record not found');

  const entryCount = buffer.readUInt16LE(eocd + 10);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  const directoryOffset = buffer.readUInt32LE(eocd + 16);

  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new InvalidZipError('Zip64 archives are not supported');
  }
  if (directoryOffset + directorySize > eocd) {
    throw new InvalidZipError('ZIP central directory is out of bounds');
  }

  const entries: ZipEntry[] = [];
  let offset = directoryOffset;
  for (let index = 0; index < entryCount; index++) {
    if (
      offset + CENTRAL_HEADER_SIZE > buffer.length ||
      buffer.readUInt32LE(offset) !== CENTRAL_HEADER_SIGNATURE
    ) {
      throw new InvalidZipError('ZIP central directory is corrupt');
    }
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);

    const nameEnd = offset + CENTRAL_HEADER_SIZE + nameLength;
    if (nameEnd > buffer.length) throw new InvalidZipError('ZIP central directory is corrupt');
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      throw new InvalidZipError('Zip64 archives are not supported');
    }

    entries.push({
      name: buffer.toString('utf8', offset + CENTRAL_HEADER_SIZE, nameEnd),
      compressedSize,
      uncompressedSize,
    });
    offset = nameEnd + extraLength + commentLength;
  }
  return entries;
}
