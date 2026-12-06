import { PDFParse } from 'pdf-parse'
import { createWorker } from 'tesseract.js'

const MAX_PDF_PAGES_FOR_OCR = 12
const MAX_EXTRACTED_CHARACTERS = 100_000
const MIN_TEXT_LENGTH = 24

export type DocumentExtraction = {
  text: string
  fields: Record<string, string>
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

function labeledValue(text: string, labels: string, maxLength = 240): string {
  const pattern = new RegExp(`(?:^|\\n)\\s*(?:${labels})\\s*[:\\-–]?\\s*([^\\n]{2,${maxLength}})`, 'i')
  const value = pattern.exec(text)?.[1]
  return value?.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() || ''
}

function normalizedDate(value: string): string {
  const iso = /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/.exec(value)
  const dayFirst = iso ? null : /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/.exec(value)
  if (!iso && !dayFirst) return ''

  const year = Number(iso?.[1] || dayFirst?.[3])
  const month = Number(iso?.[2] || dayFirst?.[2])
  const day = Number(iso?.[3] || dayFirst?.[1])
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return ''
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function extractDocumentFields(text: string): Record<string, string> {
  const fields: Record<string, string> = {}
  const add = (key: string, value: string) => {
    const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)
    if (cleaned) fields[key] = cleaned
  }

  const pan = /\b[A-Z]{5}\d{4}[A-Z]\b/i.exec(text)?.[0]
  const gstin = /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/i.exec(text)?.[0]
  const ifsc = /\b[A-Z]{4}0[A-Z0-9]{6}\b/i.exec(text)?.[0]
  const cin = /\b[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}\b/i.exec(text)?.[0]
  const registration = cin || labeledValue(text, 'LLPIN|CIN|company\\s+registration\\s+(?:number|no\\.?)|registration\\s+(?:number|no\\.?)|LLP\\s+identification\\s+number', 50).replace(/[^A-Z0-9-]/gi, '')
  if (pan) add('pan', pan.toUpperCase())
  if (gstin) add('gstin', gstin.toUpperCase())
  if (ifsc) add('ifsc', ifsc.toUpperCase())
  if (registration && /^[A-Z0-9-]{7,21}$/i.test(registration)) add('reg_no', registration.toUpperCase())

  add('legal_name', labeledValue(text, 'legal\\s+name|name\\s+of\\s+(?:the\\s+)?(?:company|business|entity|firm)|company\\s+name|business\\s+name|firm\\s+name'))
  add('trade_name', labeledValue(text, 'trade\\s+name|brand\\s+name|trade\\s+or\\s+brand\\s+name'))
  add('person_name', labeledValue(text, 'full\\s+name|name\\s+of\\s+(?:the\\s+)?(?:applicant|proprietor|owner|director|partner|individual|person)|name(?!\\s+of\\b)'))
  add('account_holder', labeledValue(text, 'account\\s+holder(?:\\s+name)?|name\\s+of\\s+(?:the\\s+)?account\\s+holder|beneficiary\\s+name|account\\s+name'))
  add('address', labeledValue(text, 'registered\\s+office\\s+address|business\\s+address|registered\\s+address|address', 300))

  const account = labeledValue(text, '(?:bank\\s+)?(?:account|a/c)\\s*(?:number|no\\.?|#)', 80).replace(/[\s-]/g, '')
  if (/^\d{9,18}$/.test(account)) add('account', account)
  add('bank_name', labeledValue(text, 'bank\\s+name|name\\s+of\\s+bank'))
  add('branch', labeledValue(text, 'branch\\s+name|branch'))
  const cheque = labeledValue(text, 'cheque\\s*(?:number|no\\.?|#)', 60).replace(/\s/g, '')
  if (/^[A-Z0-9-]{4,30}$/i.test(cheque)) add('cheque_no', cheque.toUpperCase())

  const mobileText = labeledValue(text, 'mobile(?:\\s+number)?|phone(?:\\s+number)?|contact\\s+number', 80)
  const mobile = mobileText.replace(/[^\d+]/g, '')
  if (/^(?:\+?91)?[6-9]\d{9}$/.test(mobile)) add('mobile', mobile.replace(/^\+?91(?=[6-9]\d{9}$)/, '').slice(-10))
  const email = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.exec(text)?.[0]
  if (email) add('email', email.toLowerCase())

  const dob = normalizedDate(labeledValue(text, 'date\\s+of\\s+birth|DOB', 80))
  if (dob) add('dob', dob)
  return fields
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
    const text = normalizeText(await recognizeImage(buffer))
    return { text, fields: extractDocumentFields(text) }
  }

  const parser = new PDFParse({ data: buffer })
  try {
    const result = await parser.getText({ first: MAX_PDF_PAGES_FOR_OCR })
    const embeddedText = normalizeText(result.text)
    const pageCount = Math.max(result.total, 0)

    if (embeddedText.length >= MIN_TEXT_LENGTH) {
      return {
        text: embeddedText,
        fields: extractDocumentFields(embeddedText),
        pageCount: pageCount || undefined,
        truncated: pageCount > MAX_PDF_PAGES_FOR_OCR || embeddedText.length >= MAX_EXTRACTED_CHARACTERS,
      }
    }

    const scanned = await extractScannedPdf(parser)
    const extractedText = normalizeText([embeddedText, scanned.text].filter(Boolean).join('\n\n'))
    const totalPages = Math.max(pageCount, scanned.pageCount)
    return {
      text: extractedText,
      fields: extractDocumentFields(extractedText),
      pageCount: totalPages || undefined,
      truncated: totalPages > MAX_PDF_PAGES_FOR_OCR || extractedText.length >= MAX_EXTRACTED_CHARACTERS,
    }
  } finally {
    await parser.destroy()
  }
}
