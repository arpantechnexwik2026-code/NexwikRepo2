import { NextRequest, NextResponse } from 'next/server'
import {
  AuthError,
  generateOtp,
  getSessionUser,
  hashOtp,
  removeOtpChallenge,
  removeSession,
  saveOtpChallenge,
  SESSION_TTL_SECONDS,
  verifyOtpAndCreateSession,
} from '../../../lib/auth-store'
import {
  OnboardingError,
  addDocument,
  applyDocumentPrefill,
  cancelBankChange,
  createBankChange,
  getApplicationForUser,
  getOrCreateApplication,
  getSlots,
  isSupportedEntityType,
  removeDocument,
  submitApplication,
  submitBankChange,
  toOnboardingResponse,
  updateApplicationData,
  updateBankChange,
} from '../../../lib/onboarding-store'
import {
  destroyPrivateDocument,
  privateDocumentUrl,
  uploadPrivateDocument,
} from '../../../lib/private-documents'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const SESSION_COOKIE = 'merchant_session'
const appScriptUrl = process.env.APP_SCRIPT_URL
const appScriptApiKey = process.env.APP_SCRIPT_API_KEY

type RouteContext = { params: Promise<{ path: string[] }> }
type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function jsonBody(request: NextRequest): Promise<JsonRecord | NextResponse> {
  const body: unknown = await request.json().catch(() => null)
  return isRecord(body)
    ? body
    : NextResponse.json({ error: 'Request body must be a JSON object.' }, { status: 400 })
}

function authErrorResponse(error: unknown): NextResponse {
  if (error instanceof AuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status })
  }

  console.error(
    'Authentication or MongoDB operation failed:',
    error instanceof Error ? error.message : 'Unknown error',
  )
  return NextResponse.json(
    { error: 'Authentication storage is unavailable. Check MongoDB configuration and network access.' },
    { status: 503 },
  )
}

async function sendOtpEmail(email: string, otp: string): Promise<void> {
  if (!appScriptUrl || !appScriptApiKey) {
    throw new AuthError('The email service has not been configured.', 503)
  }

  const target = new URL(appScriptUrl)
  target.searchParams.set('action', 'otp')
  target.searchParams.set('apiKey', appScriptApiKey)

  let response: Response
  try {
    response = await fetch(target, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-API-Key': appScriptApiKey,
      },
      body: JSON.stringify({
        action: 'otp',
        apiKey: appScriptApiKey,
        api_key: appScriptApiKey,
        email,
        otp,
      }),
      redirect: 'follow',
      cache: 'no-store',
    })
  } catch {
    throw new AuthError('Could not reach the email service. Try again shortly.', 502)
  }

  const responseText = await response.text()
  let result: { success?: boolean; message?: string }
  try {
    result = JSON.parse(responseText)
  } catch {
    throw new AuthError('The email service returned an invalid response.', 502)
  }

  if (!response.ok || result.success !== true) {
    throw new AuthError(result.message || 'Could not send the verification email.', 502)
  }
}

async function startAuth(request: NextRequest): Promise<NextResponse> {
  const body = await jsonBody(request)
  if (body instanceof NextResponse) return body

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const mode = body.mode
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const entityType = typeof body.entity_type === 'string' ? body.entity_type.trim() : ''
  const consent = body.consent === true

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
  }
  if (mode !== 'signup' && mode !== 'signin') {
    return NextResponse.json({ error: 'Choose signup or signin.' }, { status: 400 })
  }
  if (mode === 'signup' && (!name || !entityType || !consent)) {
    return NextResponse.json(
      { error: 'Name, entity type, and consent are required to create an account.' },
      { status: 400 },
    )
  }
  if (mode === 'signup' && !isSupportedEntityType(entityType)) {
    return NextResponse.json({ error: 'Choose a supported business entity type.' }, { status: 400 })
  }
  if (!appScriptApiKey) {
    return NextResponse.json({ error: 'The email service has not been configured.' }, { status: 503 })
  }

  const otp = generateOtp()
  const otpHash = hashOtp(email, otp, appScriptApiKey)
  let challengeSaved = false

  try {
    await saveOtpChallenge(
      { email, mode, name, entityType, consent },
      otpHash,
    )
    challengeSaved = true
    await sendOtpEmail(email, otp)
    return NextResponse.json({ success: true })
  } catch (error) {
    if (challengeSaved) {
      try {
        await removeOtpChallenge(email)
      } catch (cleanupError) {
        console.error(
          'Could not remove failed OTP challenge:',
          cleanupError instanceof Error ? cleanupError.message : 'Unknown error',
        )
      }
    }
    return authErrorResponse(error)
  }
}

async function verifyAuth(request: NextRequest): Promise<NextResponse> {
  const body = await jsonBody(request)
  if (body instanceof NextResponse) return body

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const otp = typeof body.otp === 'string' ? body.otp.trim() : ''
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(otp)) {
    return NextResponse.json({ error: 'Enter a valid email and 6-digit code.' }, { status: 400 })
  }
  if (!appScriptApiKey) {
    return NextResponse.json({ error: 'Authentication is not configured.' }, { status: 503 })
  }

  try {
    const { token } = await verifyOtpAndCreateSession(email, hashOtp(email, otp, appScriptApiKey))
    const response = NextResponse.json({ success: true })
    response.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
    })
    return response
  } catch (error) {
    return authErrorResponse(error)
  }
}

async function logout(request: NextRequest): Promise<NextResponse> {
  const token = request.cookies.get(SESSION_COOKIE)?.value
  try {
    if (token) await removeSession(token)
    const response = NextResponse.json({ success: true })
    response.cookies.set(SESSION_COOKIE, '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    })
    return response
  } catch (error) {
    return authErrorResponse(error)
  }
}

async function me(request: NextRequest): Promise<NextResponse> {
  const token = request.cookies.get(SESSION_COOKIE)?.value
  if (!token) {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }

  try {
    const user = await getSessionUser(token)
    if (!user) return NextResponse.json({ error: 'Session expired. Sign in again.' }, { status: 401 })
    const application = await getOrCreateApplication(user)
    return onboardingJson(application)
  } catch (error) {
    return onboardingErrorResponse(error)
  }
}

class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function requireUser(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value
  if (!token) throw new ApiError('Not signed in.', 401)
  const user = await getSessionUser(token)
  if (!user) throw new ApiError('Session expired. Sign in again.', 401)
  return user
}

function onboardingErrorResponse(error: unknown): NextResponse {
  if (error instanceof ApiError) {
    return NextResponse.json({ error: error.message }, { status: error.status })
  }
  if (error instanceof OnboardingError) {
    return NextResponse.json({ error: error.message }, { status: error.status })
  }

  console.error(
    'Onboarding API operation failed:',
    error instanceof Error ? error.message : 'Unknown error',
  )
  return NextResponse.json(
    { error: 'The onboarding service is temporarily unavailable. Please try again shortly.' },
    { status: 503 },
  )
}

async function readJsonObject(request: NextRequest): Promise<JsonRecord> {
  const result = await jsonBody(request)
  if (result instanceof NextResponse) throw new ApiError('Request body must be a JSON object.', 400)
  return result
}

async function meForEmail(email: string): Promise<NextResponse> {
  const application = await getApplicationForUser(email)
  return onboardingJson(application)
}

function onboardingJson(
  application: Awaited<ReturnType<typeof getApplicationForUser>>,
  extra: JsonRecord = {},
): NextResponse {
  return NextResponse.json({ ...toOnboardingResponse(application), ...extra }, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

async function uploadDocuments(request: NextRequest, email: string, slotId: string): Promise<NextResponse> {
  const form = await request.formData()
  const password = form.get('password')
  if (typeof password === 'string' && password.length) {
    throw new ApiError('Encrypted PDF unlocking is not configured. Upload an unlocked copy; it will be reviewed manually.', 501)
  }

  const files = form.getAll('files').filter((entry): entry is File => entry instanceof File)
  if (!files.length) throw new ApiError('Choose at least one file to upload.', 400)
  if (files.length > 10) throw new ApiError('Upload no more than 10 files at a time.', 400)

  let application = await getApplicationForUser(email)
  const slot = getSlots(application).find((item) => item.slot === slotId)
  if (!slot) throw new OnboardingError('The selected document slot is not part of this application.', 404)
  const editableChange = slot.change && application.data.bank_changes.some((change) =>
    change.id === slot.change && ['draft', 'changes_requested'].includes(String(change.status)),
  )
  if (!['draft', 'changes_requested'].includes(application.status) && !editableChange) {
    throw new OnboardingError('This application is locked while it is under review.', 409)
  }
  if ((slot.accept === 'image' || slot.section === 'declarations') && files.length > 1) {
    throw new ApiError('Upload one file to this slot at a time.', 400)
  }
  for (const file of files) {
    const extension = file.name.split('.').pop()?.toLowerCase()
    if (slot.accept === 'image' && !['jpg', 'jpeg', 'png'].includes(extension || '')) {
      throw new ApiError('This slot accepts JPG or PNG images only.', 400)
    }
    if (slot.section === 'declarations' && extension !== 'pdf') {
      throw new ApiError('Signed declarations must be uploaded as a PDF.', 400)
    }
  }

  const previous = application.docs.filter((document) => document.slot === slotId)
  const replaced = slot.accept === 'image' || slot.section === 'declarations'
    ? previous
    : previous.filter((document) => document.review_status === 'rejected')
  const autofilled: string[] = []
  for (const file of files) {
    const document = await uploadPrivateDocument(application._id, slotId, file)
    application = await addDocument(email, document)
    autofilled.push(...await applyDocumentPrefill(email, document.id))
  }

  for (const document of replaced) {
    await destroyPrivateDocument(document)
    await removeDocument(email, document.id)
  }
  application = await getApplicationForUser(email)
  return onboardingJson(application, { autofilled })
}

async function handleOnboarding(request: NextRequest, context: RouteContext): Promise<NextResponse | null> {
  const { path } = await context.params
  const action = path.join('/')

  if (action === 'me' && request.method === 'GET') return me(request)

  if (action.startsWith('forms/') || action.startsWith('agreement/') ||
      action.includes('/addendum/')) {
    return NextResponse.json(
      { error: 'This document template or signed agreement is not configured yet. Contact Nexwik to obtain the official form.' },
      { status: 501 },
    )
  }

  if (action === 'prefill' && request.method === 'POST') {
    try {
      const user = await requireUser(request)
      const body = await jsonBody(request)
      if (body instanceof NextResponse) return body
      const documentId = typeof body.documentId === 'string' ? body.documentId.trim() : ''
      if (!documentId || documentId.length > 80) throw new OnboardingError('Choose an uploaded document.')
      const autofilled = await applyDocumentPrefill(user.email, documentId)
      const application = await getApplicationForUser(user.email)
      return onboardingJson(application, { autofilled })
    } catch (error) {
      return onboardingErrorResponse(error)
    }
  }

  if (action.startsWith('docs/')) {
    const parts = path.slice(1)
    if (parts.length === 1 && request.method === 'POST') {
      try {
        const user = await requireUser(request)
        const slotId = decodeURIComponent(parts[0])
        return await uploadDocuments(request, user.email, slotId)
      } catch (error) {
        if (error instanceof ApiError && error.status === 501) {
          return NextResponse.json({ error: error.message }, { status: error.status })
        }
        return onboardingErrorResponse(error)
      }
    }

    if (parts.length === 2 && parts[1] === 'file' && request.method === 'GET') {
      try {
        const user = await requireUser(request)
        const application = await getApplicationForUser(user.email)
        const document = application.docs.find((item) => item.id === parts[0])
        if (!document) throw new OnboardingError('The document was not found.', 404)
        return NextResponse.redirect(privateDocumentUrl(document), {
          status: 302,
          headers: { 'Cache-Control': 'private, no-store' },
        })
      } catch (error) {
        return onboardingErrorResponse(error)
      }
    }

    if (parts.length === 2 && parts[1] === 'password' && request.method === 'POST') {
      return NextResponse.json(
        { error: 'Encrypted PDF unlocking is not configured. Upload an unlocked copy for manual review.' },
        { status: 501 },
      )
    }

    if (parts.length === 1 && request.method === 'DELETE') {
      try {
        const user = await requireUser(request)
        const application = await getApplicationForUser(user.email)
        const document = application.docs.find((item) => item.id === parts[0])
        if (!document) throw new OnboardingError('The document was not found.', 404)
        const editableChange = application.data.bank_changes.some((change) =>
          document.slot.startsWith(`change-${String(change.id)}-`) &&
          ['draft', 'changes_requested', 'cancelled'].includes(String(change.status)),
        )
        if (!['draft', 'changes_requested'].includes(application.status) && !editableChange) {
          throw new OnboardingError('This application is locked while it is under review.', 409)
        }
        await destroyPrivateDocument(document)
        await removeDocument(user.email, parts[0])
        return await meForEmail(user.email)
      } catch (error) {
        return onboardingErrorResponse(error)
      }
    }
  }

  if (action.startsWith('section/') && request.method === 'PUT') {
    try {
      const user = await requireUser(request)
      const section = decodeURIComponent(path[1] || '')
      const body = await readJsonObject(request)
      const before = ['persons', 'extra_banks'].includes(section)
        ? await getApplicationForUser(user.email)
        : null
      let application = await updateApplicationData(user.email, section, body)
      if (before) {
        const validSlots = new Set(getSlots(application).map((slot) => slot.slot))
        for (const document of before.docs.filter((item) => !validSlots.has(item.slot))) {
          await destroyPrivateDocument(document)
          await removeDocument(user.email, document.id)
        }
        application = await getApplicationForUser(user.email)
      }
      return onboardingJson(application)
    } catch (error) {
      return onboardingErrorResponse(error)
    }
  }

  if (action === 'submit' && request.method === 'POST') {
    try {
      const user = await requireUser(request)
      const body = await readJsonObject(request)
      const application = await submitApplication(user.email, body.accuracy_ack === true)
      return onboardingJson(application)
    } catch (error) {
      return onboardingErrorResponse(error)
    }
  }

  if (action === 'bank-changes' && request.method === 'POST') {
    try {
      const user = await requireUser(request)
      const application = await createBankChange(user.email)
      return onboardingJson(application)
    } catch (error) {
      return onboardingErrorResponse(error)
    }
  }

  if (path[0] === 'bank-changes' && path[1] && path.length === 2 && request.method === 'PUT') {
    try {
      const user = await requireUser(request)
      const before = await getApplicationForUser(user.email)
      const oldChange = before.data.bank_changes.find((item) => item.id === path[1])
      if (!oldChange) throw new OnboardingError('The bank account change was not found.', 404)
      const body = await readJsonObject(request)
      const application = await updateBankChange(user.email, path[1], body)
      const newChange = application.data.bank_changes.find((item) => item.id === path[1])
      const retained = new Set(
        Array.isArray(newChange?.add)
          ? newChange.add.filter(isRecord).map((account) => String(account.id))
          : [],
      )
      const removedIds = Array.isArray(oldChange.add)
        ? oldChange.add.filter(isRecord).map((account) => String(account.id)).filter((id) => !retained.has(id))
        : []
      for (const document of before.docs.filter((item) =>
        item.slot.startsWith(`change-${path[1]}-`) && removedIds.some((id) => item.slot.endsWith(`-${id}`)),
      )) {
        await destroyPrivateDocument(document)
        await removeDocument(user.email, document.id)
      }
      return onboardingJson(application)
    } catch (error) {
      return onboardingErrorResponse(error)
    }
  }

  if (path[0] === 'bank-changes' && path[1] && path[2] === 'submit' && request.method === 'POST') {
    try {
      const user = await requireUser(request)
      const body = await readJsonObject(request)
      const application = await submitBankChange(user.email, path[1], body.confirm === true)
      return onboardingJson(application)
    } catch (error) {
      return onboardingErrorResponse(error)
    }
  }

  if (path[0] === 'bank-changes' && path[1] && path[2] === 'cancel' && request.method === 'POST') {
    try {
      const user = await requireUser(request)
      const before = await getApplicationForUser(user.email)
      const application = await cancelBankChange(user.email, path[1])
      for (const document of before.docs.filter((item) => item.slot.startsWith(`change-${path[1]}-`))) {
        await destroyPrivateDocument(document)
        await removeDocument(user.email, document.id)
      }
      return onboardingJson(application)
    } catch (error) {
      return onboardingErrorResponse(error)
    }
  }

  if (path[0] === 'bank-changes' && path[1] && path[2] === 'addendum') {
    return NextResponse.json(
      { error: 'Bank Account Addendum generation and e-sign are not configured. Contact Nexwik to complete this change.' },
      { status: 501 },
    )
  }

  return null
}

async function proxy(request: NextRequest, context: RouteContext) {
  const { path } = await context.params
  const action = path.join('/')

  if (action === 'auth/start' && request.method === 'POST') return startAuth(request)
  if (action === 'auth/verify' && request.method === 'POST') return verifyAuth(request)
  if (action === 'auth/logout' && request.method === 'POST') return logout(request)
  const onboardingResponse = await handleOnboarding(request, context)
  if (onboardingResponse) return onboardingResponse

  if (!appScriptUrl || !appScriptApiKey) {
    return NextResponse.json(
      { error: 'The form service has not been configured. Please try again later.' },
      { status: 503 },
    )
  }

  const target = new URL(appScriptUrl)
  target.searchParams.set('action', action)
  target.searchParams.set('apiKey', appScriptApiKey)
  request.nextUrl.searchParams.forEach((value, key) => target.searchParams.append(key, value))

  const headers = new Headers({
    Accept: 'application/json',
    'X-API-Key': appScriptApiKey,
  })
  const contentType = request.headers.get('content-type')
  let body: BodyInit | undefined

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    if (contentType?.includes('application/json')) {
      const payload = await jsonBody(request)
      if (payload instanceof NextResponse) return payload
      body = JSON.stringify({ ...payload, action, apiKey: appScriptApiKey, api_key: appScriptApiKey })
      headers.set('Content-Type', 'application/json')
    } else {
      body = await request.arrayBuffer()
      if (contentType) headers.set('Content-Type', contentType)
    }
  }

  try {
    const response = await fetch(target, {
      method: request.method,
      headers,
      body,
      redirect: 'follow',
      cache: 'no-store',
    })
    const responseBody = await response.text()
    const responseType = response.headers.get('content-type') || 'application/json'

    return new NextResponse(responseBody, {
      status: response.status,
      headers: {
        'Content-Type': responseType,
        'Cache-Control': 'no-store',
      },
    })
  } catch {
    return NextResponse.json(
      { error: 'Could not reach the form service. Please try again shortly.' },
      { status: 502 },
    )
  }
}

export const GET = proxy
export const POST = proxy
export const PUT = proxy
export const PATCH = proxy
export const DELETE = proxy
