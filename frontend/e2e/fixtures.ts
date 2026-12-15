import JSZip from 'jszip'

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function makePdf(pages: string[]): Buffer {
  const kids: string[] = []
  let nextId = 4
  const pageObjects: Array<{ pageId: number; contentId: number; stream: string }> = []
  for (const text of pages) {
    const pageId = nextId
    const contentId = nextId + 1
    nextId += 2
    kids.push(`${pageId} 0 R`)
    const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
    const stream = text ? `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET` : ''
    pageObjects.push({ pageId, contentId, stream })
  }
  const chunks: Buffer[] = [
    Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
    Buffer.from(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>\nendobj\n`, 'latin1'),
    Buffer.from('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n', 'latin1'),
  ]
  for (const { pageId, contentId, stream } of pageObjects) {
    chunks.push(
      Buffer.from(
        `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
        'latin1',
      ),
    )
    const data = Buffer.from(stream, 'latin1')
    chunks.push(
      Buffer.concat([
        Buffer.from(`${contentId} 0 obj\n<< /Length ${data.length} >>\nstream\n`, 'latin1'),
        data,
        Buffer.from('\nendstream\nendobj\n', 'latin1'),
      ]),
    )
  }
  const head = Buffer.from('%PDF-1.4\n', 'latin1')
  const offsets: number[] = [0]
  const parts: Buffer[] = [head]
  let length = head.length
  for (const chunk of chunks) {
    offsets.push(length)
    parts.push(chunk)
    length += chunk.length
  }
  const xrefOffset = length
  parts.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`, 'latin1'))
  for (const offset of offsets.slice(1)) {
    parts.push(Buffer.from(`${String(offset).padStart(10, '0')} 00000 n \n`, 'latin1'))
  }
  parts.push(
    Buffer.from(
      `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
      'latin1',
    ),
  )
  return Buffer.concat(parts)
}

export async function makeDocx(paragraphs: string[], table: string[][] = []): Promise<Buffer> {
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  )
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  )
  const paragraphXml = (text: string) =>
    `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
  const tableXml =
    table.length > 0
      ? `<w:tbl>${table
          .map(
            (row) =>
              `<w:tr>${row
                .map((cell) => `<w:tc>${paragraphXml(cell)}</w:tc>`)
                .join('')}</w:tr>`,
          )
          .join('')}</w:tbl>`
      : ''
  const body = `${paragraphs.slice(0, 1).map(paragraphXml).join('')}${tableXml}${paragraphs
    .slice(1)
    .map(paragraphXml)
    .join('')}`
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>${body}<w:sectPr/></w:body></w:document>`,
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

export async function makeXlsx(sheets: Record<string, string[][]>): Promise<Buffer> {
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${Object.keys(sheets)
  .map(
    (_name, index) =>
      `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  )
  .join('\n')}
</Types>`,
  )
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
  )
  const sheetNames = Object.keys(sheets)
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${sheetNames
      .map((name, index) => `<sheet name="${escapeXml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
      .join('')}</sheets></workbook>`,
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheetNames
  .map(
    (_name, index) =>
      `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  )
  .join('\n')}
</Relationships>`,
  )
  sheetNames.forEach((name, index) => {
    const rows = sheets[name]
    const rowXml = rows
      .map((row, rowIndex) => {
        const cells = row
          .map((value, colIndex) => {
            if (value === '') return ''
            const col = String.fromCharCode(65 + colIndex)
            return `<c r="${col}${rowIndex + 1}" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`
          })
          .join('')
        return `<row r="${rowIndex + 1}">${cells}</row>`
      })
      .join('')
    zip.file(
      `xl/worksheets/sheet${index + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`,
    )
  })
  return zip.generateAsync({ type: 'nodebuffer' })
}
