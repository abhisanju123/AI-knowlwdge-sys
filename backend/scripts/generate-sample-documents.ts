/**
 * Generates the sample documents (Markdown, TXT, DOCX, PDF) and manifest.json into
 * data/sample-documents/. The generated files are committed, so this only needs to run when
 * the content in sampleContent.ts changes:  npm run docs:generate
 *
 * Re-running changes the DOCX/PDF bytes (embedded timestamps), which `docs:ingest` would
 * treat as a new version, so regenerate only when you mean to.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import PDFDocument from 'pdfkit';
import { SAMPLE_DOCUMENTS, type SampleDocument } from './sampleContent.js';

const OUTPUT_DIR = fileURLToPath(new URL('../../data/sample-documents/', import.meta.url));
const FIXED_DATE = new Date('2026-01-01T00:00:00Z');

function renderMarkdown(doc: SampleDocument): string {
  const lines = [`# ${doc.title}`, ''];
  for (const block of doc.blocks) {
    if (block.type === 'h1') lines.push(`## ${block.text}`, '');
    else if (block.type === 'h2') lines.push(`### ${block.text}`, '');
    else if (block.type === 'li') lines.push(`- ${block.text}`);
    else lines.push(block.text, '');
  }
  return `${lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`;
}

function renderText(doc: SampleDocument): string {
  const lines = [doc.title, '='.repeat(Math.max(doc.title.length, 3)), ''];
  let major = 0;
  let minor = 0;
  for (const block of doc.blocks) {
    if (block.type === 'h1') {
      major += 1;
      minor = 0;
      lines.push(`${major}. ${block.text}`, '');
    } else if (block.type === 'h2') {
      minor += 1;
      lines.push(`${major}.${minor} ${block.text}`, '');
    } else if (block.type === 'li') {
      lines.push(`- ${block.text}`);
    } else {
      lines.push(block.text, '');
    }
  }
  return `${lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`;
}

async function renderDocx(doc: SampleDocument): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(doc.title)] }),
  ];
  for (const block of doc.blocks) {
    if (block.type === 'h1') {
      children.push(
        new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(block.text)] }),
      );
    } else if (block.type === 'h2') {
      children.push(
        new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(block.text)] }),
      );
    } else if (block.type === 'li') {
      children.push(new Paragraph({ bullet: { level: 0 }, children: [new TextRun(block.text)] }));
    } else {
      children.push(new Paragraph({ children: [new TextRun(block.text)] }));
    }
  }
  return Packer.toBuffer(
    new Document({ creator: 'Nexa Sample Generator', title: doc.title, sections: [{ children }] }),
  );
}

function renderPdf(doc: SampleDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({
      size: 'A4',
      margin: 56,
      info: { Title: doc.title, Author: 'Nexa Sample Generator', CreationDate: FIXED_DATE },
    });
    const chunks: Buffer[] = [];
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    pdf.font('Helvetica-Bold').fontSize(22).text(doc.title).moveDown(0.8);
    for (const block of doc.blocks) {
      if (block.type === 'h1') {
        pdf.moveDown(0.6).font('Helvetica-Bold').fontSize(16).text(block.text).moveDown(0.3);
      } else if (block.type === 'h2') {
        pdf.moveDown(0.4).font('Helvetica-Bold').fontSize(13).text(block.text).moveDown(0.2);
      } else if (block.type === 'li') {
        pdf
          .font('Helvetica')
          .fontSize(11)
          .text(`\u2022 ${block.text}`, { indent: 10 })
          .moveDown(0.2);
      } else {
        pdf.font('Helvetica').fontSize(11).text(block.text).moveDown(0.5);
      }
    }
    pdf.end();
  });
}

async function render(doc: SampleDocument): Promise<string | Buffer> {
  switch (doc.format) {
    case 'md':
      return renderMarkdown(doc);
    case 'txt':
      return renderText(doc);
    case 'docx':
      return renderDocx(doc);
    case 'pdf':
      return renderPdf(doc);
  }
}

async function main(): Promise<void> {
  for (const doc of SAMPLE_DOCUMENTS) {
    const path = join(OUTPUT_DIR, doc.file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, await render(doc));
    process.stdout.write(`wrote ${doc.file}\n`);
  }

  const manifest = SAMPLE_DOCUMENTS.map(({ blocks: _blocks, format: _format, ...entry }) => entry);
  await writeFile(join(OUTPUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(`wrote manifest.json (${manifest.length} documents)\n`);
}

await main();
