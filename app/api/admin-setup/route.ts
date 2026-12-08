import { createHash, timingSafeEqual } from 'node:crypto'
import { MongoServerError } from 'mongodb'
import { adminTrustedOrigins, getAdminAuth } from '@/lib/admin-auth'
import { getMongoDb } from '@/lib/mongodb'

export const runtime = 'nodejs'

function validOrigin(request: Request) {
  const origin = request.headers.get('origin')
  if (!origin) return false
  const base = process.env.BETTER_AUTH_URL
  const allowed = [...adminTrustedOrigins(), ...(base ? [base] : [])]
  return allowed.some((value) => {
    try { return new URL(value).origin === origin } catch { return false }
  })
}

export async function POST(request: Request) {
  if (!validOrigin(request)) return Response.json({ error: 'Request not allowed.' }, { status: 403 })
  const configured = process.env.ADMIN_BOOTSTRAP_TOKEN
  if (!configured || configured.length < 32 || !process.env.BETTER_AUTH_SECRET || process.env.BETTER_AUTH_SECRET.length < 32) {
    return Response.json({ error: 'Admin setup is not configured with sufficiently strong secrets.' }, { status: 503 })
  }
  const input = await request.json().catch(() => null)
  if (!input || typeof input !== 'object' || Array.isArray(input)) return Response.json({ error: 'Invalid request.' }, { status: 400 })
  const { email, password, token } = input as Record<string, unknown>
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || typeof password !== 'string' || password.length < 12 || password.length > 128 || typeof token !== 'string' || token.length > 512) {
    return Response.json({ error: 'Enter a valid email, a password of 12–128 characters, and your setup token.' }, { status: 400 })
  }
  try {
    const db = await getMongoDb()
    const attempts = db.collection<{ _id: string; count: number }>('nexwik_admin_setup_attempts')
    const bucket = String(Math.floor(Date.now() / 60000))
    const counter = await attempts.findOneAndUpdate({ _id: bucket }, { $inc: { count: 1 } }, { upsert: true, returnDocument: 'after' })
    if (!counter || counter.count > 5) return Response.json({ error: 'Too many attempts. Try again later.' }, { status: 429 })
    const digest = (value: string) => createHash('sha256').update(value).digest()
    if (!timingSafeEqual(digest(token), digest(configured))) return Response.json({ error: 'Setup could not be completed.' }, { status: 403 })

    const normalizedEmail = email.trim().toLowerCase()
    const bootstrap = db.collection<{ _id: string; key: string; state: string; userId?: string }>('nexwik_admin_bootstrap')
    try {
      await bootstrap.insertOne({ _id: 'initial-admin', key: 'initial-admin', state: 'pending' })
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) return Response.json({ error: 'Administrator setup is already complete or requires recovery.' }, { status: 409 })
      throw error
    }
    if (await db.collection('nexwik_admin_users').findOne({ email: normalizedEmail })) {
      return Response.json({ error: 'Administrator setup requires recovery.' }, { status: 409 })
    }
    const auth = await getAdminAuth()
    const result = await auth.api.signUpEmail({ body: { email: normalizedEmail, password, name: 'Administrator' } })
    await bootstrap.updateOne({ _id: 'initial-admin', state: 'pending' }, { $set: { state: 'complete', userId: result.user.id } })
    return Response.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('Admin setup unavailable:', error instanceof Error ? error.message : 'Unknown error')
    return Response.json({ error: 'Setup could not be completed. Contact your administrator.' }, { status: 503 })
  }
}
