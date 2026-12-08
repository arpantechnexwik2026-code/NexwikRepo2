import type { Metadata } from 'next'
import { AdminAuthForm } from './admin-auth-form'
import styles from './sign-in.module.css'

export const metadata: Metadata = { title: 'Nexwik Onboarding Admin', description: 'Nexwik merchant application administration.', robots: { index: false, follow: false } }

export default function AdminPage() {
  return <main className={`${styles.page} font-sans`}><section className={styles.card} aria-labelledby="admin-title">
    <img className={styles.logo} src="/img/nexwik-mark-clear.png" width="58" height="58" alt="Nexwik" />
    <h1 id="admin-title">Nexwik Admin</h1><p className={styles.subtitle}>Sign in to review merchant applications.</p>
    <AdminAuthForm />
  </section></main>
}
