import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import PDFDocument from 'pdfkit';

export type DocxBlock = { kind: 'title' | 'h1' | 'h2' | 'p' | 'li'; text: string };

/** Builds a real .docx file in memory. */
export function buildDocx(blocks: DocxBlock[]): Promise<Buffer> {
  const children = blocks.map((block) => {
    const run = [new TextRun(block.text)];
    switch (block.kind) {
      case 'title':
        return new Paragraph({ heading: HeadingLevel.TITLE, children: run });
      case 'h1':
        return new Paragraph({ heading: HeadingLevel.HEADING_1, children: run });
      case 'h2':
        return new Paragraph({ heading: HeadingLevel.HEADING_2, children: run });
      case 'li':
        return new Paragraph({ bullet: { level: 0 }, children: run });
      case 'p':
        return new Paragraph({ children: run });
    }
  });
  return Packer.toBuffer(new Document({ sections: [{ children }] }));
}

export interface PdfLine {
  text: string;
  size?: number;
  bold?: boolean;
}

/** Builds a real PDF; every inner array becomes one page. */
export function buildPdf(pages: PdfLine[][], options: { title?: string } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({
      size: 'A4',
      margin: 56,
      info: {
        ...(options.title ? { Title: options.title } : {}),
        CreationDate: new Date('2026-01-01T00:00:00Z'),
      },
    });
    const chunks: Buffer[] = [];
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    pages.forEach((lines, index) => {
      if (index > 0) pdf.addPage();
      for (const line of lines) {
        pdf
          .font(line.bold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(line.size ?? 11)
          .text(line.text)
          .moveDown(0.4);
      }
    });
    pdf.end();
  });
}

/**
 * A minimal ZIP whose central directory declares the given entries. The entries carry no real
 * data - enough for the structural checks of the ZIP inspector and DOCX validation.
 */
export function buildFakeZip(entries: { name: string; uncompressedSize?: number }[]): Buffer {
  const localHeader = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  const central: Buffer[] = [];
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt32LE(0, 20); // compressed size
    header.writeUInt32LE(entry.uncompressedSize ?? 10, 24);
    header.writeUInt16LE(name.length, 28);
    central.push(header, name);
  }
  const directory = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(localHeader.length, 16);
  return Buffer.concat([localHeader, directory, eocd]);
}
