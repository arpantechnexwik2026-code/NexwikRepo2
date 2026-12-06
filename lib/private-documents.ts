import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { v2 as cloudinary } from 'cloudinary'
import { extractDocumentText } from './document-extraction'
import { OnboardingError, type OnboardingDocument } from './onboarding-store'

const MAX_FILE_BYTES = 10 * 1024 * 1024
const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
}

function getCloudinary() {
  const cloudinaryUrl = process.env.CLOUDINARY_URL?.trim()
  if (!cloudinaryUrl) throw new Error('CLOUDINARY_URL is not configured.')
  cloudinary.config({ cloudinary_url: cloudinaryUrl })
  return cloudinary
}

function fileExtension(name: string): string {
  const match = /\.([a-z0-9]{1,8})$/i.exec(name)
  return match?.[1].toLowerCase() || ''
}

function validFileSignature(extension: string, buffer: Buffer): boolean {
  if (extension === 'pdf') return buffer.subarray(0, 5).toString('ascii') === '%PDF-'
  if (extension === 'png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (extension === 'jpg' || extension === 'jpeg') {
    return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  }
  return false
}

export async function uploadPrivateDocument(
  applicationId: string,
  slot: string,
  file: File,
): Promise<OnboardingDocument> {
  if (file.size < 1 || file.size > MAX_FILE_BYTES) {
    throw new OnboardingError('Each file must be between 1 byte and 10 MB.')
  }

  const extension = fileExtension(file.name)
  const contentType = MIME_BY_EXTENSION[extension]
  if (!contentType || (file.type && file.type !== contentType)) {
    throw new OnboardingError('Only PDF, JPG, and PNG documents are accepted.')
  }
  const buffer = Buffer.from(await file.arrayBuffer())
  if (!validFileSignature(extension, buffer)) {
    throw new OnboardingError('The file contents do not match its PDF, JPG, or PNG extension.')
  }

  const client = getCloudinary()
  let parseStatus: 'done' | 'failed' = 'failed'
  let parsed: OnboardingDocument['parsed'] = { fields: {} }
  try {
    const extraction = await extractDocumentText(buffer, contentType)
    if (extraction.text) {
      parsed = {
        fields: extraction.fields,
        text: extraction.text,
        pageCount: extraction.pageCount,
        truncated: extraction.truncated,
      }
      parseStatus = 'done'
    }
  } catch {
    // Keep the private upload available for manual review if OCR cannot process it.
  }

  const publicId = `nexwik/onboarding/${applicationId}/${randomUUID()}`
  const uploaded = await new Promise<{ public_id: string; format: string }>((resolve, reject) => {
    const stream = client.uploader.upload_stream(
      {
        resource_type: 'raw',
        type: 'authenticated',
        access_mode: 'authenticated',
        public_id: publicId,
        overwrite: false,
        use_filename: false,
        unique_filename: false,
      },
      (error, result) => {
        if (error) reject(error)
        else if (!result?.public_id || !result.format) reject(new Error('Cloudinary returned incomplete upload metadata.'))
        else resolve({ public_id: result.public_id, format: result.format })
      },
    )
    Readable.from([buffer]).pipe(stream)
  })

  return {
    id: randomUUID(),
    slot,
    name: file.name.slice(0, 200),
    size: buffer.length,
    contentType,
    publicId: uploaded.public_id,
    format: uploaded.format,
    resourceType: 'raw',
    uploadedAt: new Date(),
    review_status: 'pending',
    parse_status: parseStatus,
    parsed,
  }
}

export function privateDocumentUrl(document: OnboardingDocument): string {
  const expiresAt = Math.floor(Date.now() / 1000) + 60
  return getCloudinary().utils.private_download_url(
    document.publicId,
    document.format,
    {
      resource_type: document.resourceType,
      type: 'authenticated',
      expires_at: expiresAt,
      attachment: true,
    },
  )
}

export async function destroyPrivateDocument(document: OnboardingDocument): Promise<void> {
  const result = await getCloudinary().uploader.destroy(document.publicId, {
    resource_type: document.resourceType,
    type: 'authenticated',
    invalidate: true,
  })
  if (result.result !== 'ok' && result.result !== 'not found') {
    throw new Error(`Cloudinary did not delete the document (status: ${String(result.result)}).`)
  }
}

