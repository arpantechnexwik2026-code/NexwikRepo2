import { AdminAuthForm } from '../admin-auth-form'
import styles from '../sign-in.module.css'

export default function AdminSetupPage() {
  return <main className={`${styles.page} font-sans`}><section className={styles.card} aria-labelledby="setup-title">
    <img className={styles.logo} src="/img/nexwik-mark-clear.png" width="58" height="58" alt="Nexwik" />
    <h1 id="setup-title">Administrator setup</h1><p className={styles.subtitle}>Create the first administrator account.</p>
    <AdminAuthForm setup />
  </section></main>
}
