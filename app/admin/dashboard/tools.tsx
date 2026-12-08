import { ArrowLeft } from 'lucide-react'
import type { AdminView } from './view'
import styles from './dashboard.module.css'

const details = {
  'statement-splitter': {
    title: 'Statement Splitter',
    description: 'Add your consolidated bank statement to sort transactions by date and split them by month and company.',
    message: 'Statement splitting and workbook downloads are not connected in this project yet.',
  },
  'pending-recon': {
    title: 'Pending Recon',
    description: 'Find transactions that are still pending in your report but already success or failure on the payout portal.',
    message: 'Automatic runs, report matching and email delivery are not connected in this project yet.',
  },
  'bank-consolidator': {
    title: 'Bank Consolidator',
    description: 'Add bank statements to a master register, bank by bank, and download the result in the fixed template.',
    message: 'The master register and statement upload are not connected in this project yet.',
  },
} as const

export function AdminTools({ view }: { view: Exclude<AdminView, 'dashboard' | 'bank-changes' | 'enquiries'> }) {
  const tool = details[view]
  return <div className={styles.toolPage}>
    <a className={styles.backLink} href="/admin/dashboard"><ArrowLeft size={15} /> Back to admin</a>
    <header className={styles.toolHeader}><h1>{tool.title}</h1><p>{tool.description}</p></header>
    {view === 'statement-splitter' && <div className={styles.toolLayout}><section className={styles.panel}><h2>Statement file</h2><p>Excel or CSV statement</p><div className={styles.dropzone}>Statement upload unavailable</div></section><section className={styles.panel}><h2>Months</h2><p>{tool.message}</p></section></div>}
    {view === 'pending-recon' && <><section className={styles.panel}><h2>Automatic runs</h2><p>{tool.message}</p></section><h2 className={styles.sectionTitle}>Check two files yourself</h2><div className={styles.toolLayout}><section className={styles.panel}><h2>Our pending transaction report</h2><p>From your portal, matched on Report Id.</p><div className={styles.dropzone}>File matching unavailable</div></section><section className={styles.panel}><h2>Payout report</h2><p>From the payout portal, matched on Client Ref No.</p><div className={styles.dropzone}>File matching unavailable</div></section></div></>}
    {view === 'bank-consolidator' && <><div className={styles.metricRow}><div className={styles.metric}><small>NEXT SL NO</small><strong>—</strong></div><div className={styles.metric}><small>ROWS SAVED</small><strong>—</strong></div><div className={styles.metric}><small>COVERS</small><strong>—</strong></div></div><section className={styles.panel}><h2>Today’s statements</h2><p>{tool.message}</p><div className={styles.dropzone}>Statement upload unavailable</div></section></>}
  </div>
}
