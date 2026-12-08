import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { MongoServerError } from 'mongodb'
import { toNextJsHandler } from 'better-auth/next-js'
import { adminTrustedOrigins, getAdminAuth } from '@/lib/admin-auth'
import { getMongoDb } from '@/lib/mongodb'

export const runtime = 'nodejs'

const internalEmail = 'password-admin@nexwik.invalid'
type Context = { params: Promise<{ all: string[] }> }

function validOrigin(request: Request) {
  const origin = request.headers.get('origin')
  const allowed = [...adminTrustedOrigins(), ...(process.env.BETTER_AUTH_URL ? [process.env.BETTER_AUTH_URL] : [])]
  return !!origin && allowed.some((value) => {
    try { return new URL(value).origin === origin } catch { return false }
  })
}

async function passwordLogin(request: Request) {
  if (!validOrigin(request)) return Response.json({ error: 'Request not allowed.' }, { status: 403 })
  const configured = process.env.ADMIN_PASSWORD
  const secret = process.env.BETTER_AUTH_SECRET
  if (!configured || !secret || secret.length < 32) return Response.json({ error: 'Authentication is unavailable.' }, { status: 503 })
  if (Number(request.headers.get('content-length') || 0) > 4096) return Response.json({ error: 'Invalid request.' }, { status: 400 })
  const input = await request.json().catch(() => null)
  if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.password !== 'string' || input.password.length > 128) {
    return Response.json({ error: 'Invalid request.' }, { status: 400 })
  }

  const db = await getMongoDb()
  const attempts = db.collection<{ _id: string; bucket: number; count: number }>('nexwik_admin_password_attempts')
  const bucket = Math.floor(Date.now() / 60000)
  const counter = await attempts.findOneAndUpdate(
    { _id: 'password-login' },
    [{ $set: { count: { $cond: [{ $eq: ['$bucket', bucket] }, { $add: [{ $ifNull: ['$count', 0] }, 1] }, 1] }, bucket } }],
    { upsert: true, returnDocument: 'after' },
  )
  if (!counter || counter.count > 5) return Response.json({ error: 'Too many attempts. Try again later.' }, { status: 429 })
  const digest = (value: string) => createHash('sha256').update(value).digest()
  if (!timingSafeEqual(digest(input.password), digest(configured))) return Response.json({ error: 'Unable to sign in.' }, { status: 401 })

  const bootstrap = db.collection<{ _id: string; key: string; state: string; userId?: string }>('nexwik_admin_bootstrap')
  let grant = await bootstrap.findOne({ _id: 'password-admin', key: 'password-admin', state: 'complete' })
  const auth = await getAdminAuth()
  const internalPassword = createHmac('sha256', secret).update('nexwik-password-admin-v1').digest('hex')
  if (!grant) {
    try {
      await bootstrap.insertOne({ _id: 'password-admin', key: 'password-admin', state: 'pending' })
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) return Response.json({ error: 'Authentication is temporarily unavailable.' }, { status: 503 })
      throw error
    }
    if (await db.collection('nexwik_admin_users').findOne({ email: internalEmail })) return Response.json({ error: 'Authentication requires administrator recovery.' }, { status: 503 })
    const created = await auth.api.signUpEmail({ body: { email: internalEmail, password: internalPassword, name: 'Administrator' } })
    const updated = await bootstrap.updateOne({ _id: 'password-admin', state: 'pending' }, { $set: { state: 'complete', userId: created.user.id } })
    if (updated.modifiedCount !== 1) return Response.json({ error: 'Authentication is temporarily unavailable.' }, { status: 503 })
    grant = await bootstrap.findOne({ _id: 'password-admin', key: 'password-admin', state: 'complete', userId: created.user.id })
    if (!grant) return Response.json({ error: 'Authentication is temporarily unavailable.' }, { status: 503 })
  }
  const response = await auth.api.signInEmail({ body: { email: internalEmail, password: internalPassword }, headers: request.headers, asResponse: true })
  if (!response.ok) return Response.json({ error: 'Unable to sign in.' }, { status: response.status })
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  for (const cookie of response.headers.getSetCookie()) headers.append('Set-Cookie', cookie)
  return Response.json({ success: true }, { headers })
}

async function handle(request: Request, context: Context) {
  const path = (await context.params).all.join('/')
  const allowed = request.method === 'GET' ? path === 'get-session' : ['password-login', 'sign-in/email', 'sign-out'].includes(path)
  if (!allowed) return new Response('Not found', { status: 404 })
  try {
    if (request.method === 'POST' && path === 'password-login') return await passwordLogin(request)
    const handlers = toNextJsHandler(await getAdminAuth())
    return request.method === 'GET' ? handlers.GET(request) : handlers.POST(request)
  } catch (error) {
    console.error('Admin authentication unavailable:', error instanceof Error ? error.message : 'Unknown error')
    return Response.json({ error: 'Authentication is temporarily unavailable.' }, { status: 503 })
  }
}

export const GET = handle
export const POST = handle
