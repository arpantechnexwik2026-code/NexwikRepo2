import 'server-only'

import { betterAuth } from 'better-auth'
import { mongodbAdapter } from 'better-auth/adapters/mongodb'
import { getMongoDb } from '@/lib/mongodb'

export function adminTrustedOrigins(): string[] {
  const values = process.env.NODE_ENV === 'development'
    ? ['http://localhost:3000', process.env.V0_RUNTIME_URL, process.env.V0_DEV_APP_URL, process.env.V0_BUILD_URL, process.env.V0_SANDBOX_URL]
    : [process.env.VERCEL_URL && `https://${process.env.VERCEL_URL}`, process.env.VERCEL_BRANCH_URL && `https://${process.env.VERCEL_BRANCH_URL}`, process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`]
  return values.filter((value): value is string => Boolean(value))
}

export async function getAdminAuth() {
  const db = await getMongoDb()
  return betterAuth({
    database: mongodbAdapter(db),
    basePath: '/api/admin-auth',
    baseURL: process.env.BETTER_AUTH_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : process.env.V0_RUNTIME_URL),
    trustedOrigins: adminTrustedOrigins(),
    emailAndPassword: { enabled: true, autoSignIn: false, minPasswordLength: 12, maxPasswordLength: 128 },
    user: { modelName: 'nexwik_admin_users' },
    session: { modelName: 'nexwik_admin_sessions', expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    account: { modelName: 'nexwik_admin_accounts' },
    verification: { modelName: 'nexwik_admin_verifications' },
    rateLimit: { enabled: true, storage: 'database', customRules: { '/sign-in/email': { window: 60, max: 5 } } },
    advanced: {
      cookiePrefix: 'nexwik_admin',
      ...(process.env.NODE_ENV === 'development' ? { defaultCookieAttributes: { sameSite: 'none' as const, secure: true } } : {}),
    },
  })
}

export async function getAuthorizedAdmin(requestHeaders: Headers) {
  const auth = await getAdminAuth()
  const session = await auth.api.getSession({ headers: requestHeaders })
  if (!session?.user) return null
  const db = await getMongoDb()
  const grant = await db.collection('nexwik_admin_bootstrap').findOne({ key: { $in: ['initial-admin', 'password-admin'] }, state: 'complete', userId: session.user.id })
  return grant ? session.user : null
}
