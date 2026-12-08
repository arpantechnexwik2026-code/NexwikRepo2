'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { createAuthClient } from 'better-auth/react'
import styles from './sign-in.module.css'

const authClient = createAuthClient({ basePath: '/api/admin-auth' })

export function AdminAuthForm({ setup = false }: { setup?: boolean }) {
  const router = useRouter()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [complete, setComplete] = useState(false)
  const [showPassword, setShowPassword] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage('')
    setBusy(true)
    const data = new FormData(event.currentTarget)
    const email = String(data.get('email') || '').trim()
    const password = String(data.get('password') || '')
    try {
      if (setup) {
        const response = await fetch('/api/admin-setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, token: data.get('token') }) })
        const result = await response.json()
        if (!response.ok) { setMessage(result.error || 'Setup could not be completed.'); return }
        setComplete(true)
      } else {
        const response = await fetch('/api/admin-auth/password-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) })
        if (!response.ok) {
          setMessage(response.status === 429 ? 'Too many attempts. Please wait a minute and try again.' : response.status === 401 ? 'Unable to sign in. Check your password and try again.' : 'Sign-in is temporarily unavailable. Please try again later.')
          return
        }
        router.push('/admin/dashboard')
        router.refresh()
      }
    } catch {
      setMessage('The service is temporarily unavailable. Please try again.')
    } finally { setBusy(false) }
  }

  if (complete) return <p className={styles.notice} role="status">Administrator created. <a href="/admin">Sign in</a> with your new credentials.</p>
  return <form className={styles.form} onSubmit={submit}>
    {setup && <><label htmlFor="admin-email">Email</label><input id="admin-email" name="email" type="email" autoComplete="username" required maxLength={254} /></>}
    <label htmlFor="admin-password">Password</label>
    <div className={styles.passwordField}>
      <input id="admin-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete={setup ? 'new-password' : 'current-password'} placeholder="Enter your password" required minLength={setup ? 12 : undefined} maxLength={128} />
      <button className={styles.visibilityToggle} type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>{showPassword ? 'Hide' : 'Show'}</button>
    </div>
    {setup && <><label htmlFor="admin-token">Setup token</label><input id="admin-token" name="token" type="password" autoComplete="off" required maxLength={512} /><p className={styles.notice}>Use the private ADMIN_BOOTSTRAP_TOKEN you configured. Choose a new password of at least 12 characters.</p></>}
    {message && <p className={styles.notice} role="alert">{message}</p>}
    <button type="submit" disabled={busy}>{busy ? 'Please wait…' : setup ? 'Create administrator' : 'Sign in'}</button>
    {setup && <p className={styles.notice}><a href="/admin">Back to sign in</a></p>}
  </form>
}

export function SignOutButton() {
  const router = useRouter()
  return <button type="button" onClick={async () => { await authClient.signOut(); router.push('/admin'); router.refresh() }}>Sign out</button>
}
