import { PDFParse } from 'pdf-parse'
import { createWorker } from 'tesseract.js'

const MAX_PDF_PAGES_FOR_OCR = 12
const MAX_EXTRACTED_CHARACTERS = 100_000
const MIN_TEXT_LENGTH = 24

export type DocumentExtraction = {
  text: string
  pageCount?: number
  truncated?: boolean
}

function normalizeText(value: string): string {
  const normalized = value
    .replace(/\r\n?/g, '\n')
    .replace(/--+\s*\d+\s+of\s+\d+\s*--+/gi, '')
    .replace(/\u0000/g, '')
    .replace(/[\t\f\v ]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const paragraphs = normalized.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean)
  return paragraphs.filter((paragraph, index) => index === 0 || paragraph !== paragraphs[index - 1]).join('\n\n').slice(0, MAX_EXTRACTED_CHARACTERS)
}

async function recognizeImage(image: Buffer): Promise<string> {
  const worker = await createWorker('eng')
  try {
    const result = await worker.recognize(image)
    return result.data.text
  } finally {
    await worker.terminate()
  }
}

async function extractScannedPdf(parser: PDFParse): Promise<{ text: string; pageCount: number }> {
  const screenshots = await parser.getScreenshot({
    first: MAX_PDF_PAGES_FOR_OCR,
    scale: 1.35,
    imageBuffer: true,
  })
  const worker = await createWorker('eng')
  const pages: string[] = []

  try {
    for (const page of screenshots.pages) {
      const result = await worker.recognize(Buffer.from(page.data))
      if (result.data.text.trim()) pages.push(result.data.text.trim())
    }
  } finally {
    await worker.terminate()
  }

  return { text: pages.join('\n\n'), pageCount: screenshots.total }
}

export async function extractDocumentText(buffer: Buffer, contentType: string): Promise<DocumentExtraction> {
  if (contentType.startsWith('image/')) {
    return { text: normalizeText(await recognizeImage(buffer)) }
  }

  const parser = new PDFParse({ data: buffer })
  try {
    const result = await parser.getText({ first: MAX_PDF_PAGES_FOR_OCR })
    const embeddedText = normalizeText(result.text)
    const pageCount = Math.max(result.total, 0)

    if (embeddedText.length >= MIN_TEXT_LENGTH) {
      return {
        text: embeddedText,
        pageCount: pageCount || undefined,
        truncated: pageCount > MAX_PDF_PAGES_FOR_OCR || embeddedText.length >= MAX_EXTRACTED_CHARACTERS,
      }
    }

    const scanned = await extractScannedPdf(parser)
    const extractedText = normalizeText([embeddedText, scanned.text].filter(Boolean).join('\n\n'))
    const totalPages = Math.max(pageCount, scanned.pageCount)
    return {
      text: extractedText,
      pageCount: totalPages || undefined,
      truncated: totalPages > MAX_PDF_PAGES_FOR_OCR || extractedText.length >= MAX_EXTRACTED_CHARACTERS,
    }
  } finally {
    await parser.destroy()
  }
}
