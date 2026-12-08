'use client'

import { useState } from 'react'
import { ChevronRight, Columns3, Landmark, LayoutGrid, ListChecks, LogOut, Mail, Search, Sun } from 'lucide-react'
import type { MerchantAccountSummary, NexwikApplicationSummary } from '@/lib/nexwik-admin-data'
import { SignOutButton } from '../admin-auth-form'
import { AdminTools } from './tools'
import styles from './dashboard.module.css'

type View = 'dashboard' | 'bank-changes' | 'enquiries' | 'statement-splitter' | 'pending-recon' | 'bank-consolidator'

const overview = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutGrid },
  { id: 'bank-changes', label: 'Bank changes', icon: Landmark },
  { id: 'enquiries', label: 'Enquiries', icon: Mail },
] as const
const tools = [
  { id: 'statement-splitter', label: 'Statement Splitter', icon: Columns3 },
  { id: 'pending-recon', label: 'Pending Recon', icon: ListChecks },
  { id: 'bank-consolidator', label: 'Bank Consolidator', icon: Landmark },
] as const

function Sidebar({ view, email, toggleTheme }: { view: View; email: string; toggleTheme: () => void }) {
  return <aside className={styles.sidebar} aria-label="Admin menu">
    <a className={styles.brand} href="/admin/dashboard"><img src="/img/nexwik-mark-clear.png" alt="" width="38" height="38" /><strong>Nexwik</strong><span>ADMIN</span></a>
    <nav aria-label="Admin navigation">
      <p className={styles.caption}>OVERVIEW</p>
      {overview.map(({ id, label, icon: Icon }) => <a key={id} className={view === id ? styles.active : ''} href={id === 'dashboard' ? '/admin/dashboard' : `/admin/dashboard?view=${id}`} aria-current={view === id ? 'page' : undefined}><Icon size={17} />{label}</a>)}
      <p className={styles.caption}>TOOLS</p>
      {tools.map(({ id, label, icon: Icon }) => <a key={id} className={view === id ? styles.active : ''} href={`/admin/dashboard?view=${id}`} aria-current={view === id ? 'page' : undefined}><Icon size={17} />{label}</a>)}
    </nav>
    <div className={styles.sideFoot}><button className={styles.themeButton} type="button" onClick={toggleTheme}><Sun size={17} />Theme</button><div className={styles.signOut}><LogOut size={17} /><SignOutButton /></div><p className={styles.account}>{email}</p></div>
  </aside>
}

function Dashboard({ applications, accounts, errors, bankChanges }: { applications: NexwikApplicationSummary[]; accounts: MerchantAccountSummary[]; errors: string[]; bankChanges: boolean }) {
  const [search, setSearch] = useState('')
  const query = search.toLowerCase().trim()
  const results = applications.filter((item) => [item.companyName, item.email, item.id, item.companyType].some((value) => value.toLowerCase().includes(query)))
  const accountResults = accounts.filter((item) => [item.name, item.email, item.entityType].some((value) => value.toLowerCase().includes(query)))
  const date = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())
  const cards = [{ label: 'Needs review', detail: 'Review queue' }, { label: 'Waiting for merchant', detail: 'Updating their documents' }, { label: 'Signing', detail: 'e-Stamp and eSign' }]
  return <div className={styles.dashboardGrid}>
    <div className={styles.primary}>
      <div className={styles.topbar}><label className={styles.search}><Search size={18} /><span className="sr-only">Search merchant applications</span><input type="search" placeholder="Search merchant, application ID or email..." value={search} onChange={(event) => setSearch(event.target.value)} /></label><a className={styles.primaryButton} href="/onboarding">+ Onboard a merchant</a></div>
      <header className={styles.hero}><p>{date}</p><h1>Merchant onboarding</h1><span>Your applications, all in one place.</span></header>
      <div className={styles.statusGrid}>{cards.map((card) => <div className={styles.statusCard} key={card.label}><span className={styles.statusCount}>—</span><div><small>{card.detail}</small><strong>{card.label}</strong></div><ChevronRight size={17} /></div>)}</div>
      <section className={styles.tableCard} aria-label="Merchant applications">
        <div className={styles.tabs}><span>Needs review <small>—</small></span><span>Waiting for merchant <small>—</small></span><span>Signing <small>—</small></span><span>Signed <small>—</small></span><span>In progress <small>—</small></span><a className={bankChanges ? styles.selectedTab : ''} href="/admin/dashboard?view=bank-changes">Bank changes <small>—</small></a><a className={!bankChanges ? styles.selectedTab : ''} href="/admin/dashboard">All <small>{errors.some((item) => item.includes('applications')) ? '—' : applications.length}</small></a></div>
        {bankChanges ? <p className={styles.empty}>Bank change records are not connected to this dashboard yet.</p> : <div className={styles.tableWrap}><table><thead><tr><th>MERCHANT</th><th>APPLICATION ID</th><th>BUSINESS TYPE</th><th>STATUS / STEP</th></tr></thead><tbody>{results.map((item, index) => <tr key={`${item.id}-${index}`}><td><strong>{item.companyName || 'Unnamed merchant'}</strong><small>{item.email || 'Email unavailable'}</small></td><td>{item.id || '—'}</td><td>{item.companyType || '—'}</td><td>{item.status || item.currentStep || '—'}</td></tr>)}</tbody></table>{results.length === 0 && <p className={styles.empty}>{search ? 'No applications match your search.' : 'No applications found.'}</p>}</div>}
        {!bankChanges && <p className={styles.footnote}>Showing up to 200 applications from each connected collection.</p>}
      </section>
      {!bankChanges && <section className={styles.tableCard} aria-label="Registered merchant accounts"><div className={styles.panelHeading}><h2>Registered merchant accounts</h2><span>{errors.includes('Merchant accounts') ? 'Unavailable' : accounts.length}</span></div><div className={styles.tableWrap}><table><thead><tr><th>NAME</th><th>EMAIL</th><th>BUSINESS TYPE</th></tr></thead><tbody>{accountResults.map((account, index) => <tr key={`${account.email}-${index}`}><td>{account.name || '—'}</td><td>{account.email || '—'}</td><td>{account.entityType || '—'}</td></tr>)}</tbody></table>{accountResults.length === 0 && <p className={styles.empty}>{query ? 'No accounts match your search.' : 'No registered merchant accounts found.'}</p>}</div><p className={styles.footnote}>Showing up to 200 accounts.</p></section>}
      {errors.length > 0 && <p className={styles.footnote} role="alert">Temporarily unavailable: {errors.join(', ')}. Please try again later.</p>}
      <p className={styles.footnote}>Accounts and applications are read-only. Review stages and bank change data are not connected yet.</p>
    </div>
    <aside className={styles.rightColumn} aria-label="Dashboard summary">
      <section className={styles.panel}><div className={styles.panelHeading}><h2>This month</h2><span>{new Intl.DateTimeFormat('en', { month: 'long' }).format(new Date())}</span></div><div className={styles.ring}><strong>—</strong><small>signed</small></div><h3>Monthly overview</h3><p>Submission and signing statistics are not connected yet.</p></section>
      <section className={styles.panel}><div className={styles.panelHeading}><h2>Waiting on merchants</h2></div><p>Merchant reminder data is not connected yet.</p></section>
      <section className={styles.panel}><div className={styles.panelHeading}><h2>Recent activity</h2></div><p>Activity history is not connected yet.</p></section>
    </aside>
  </div>
}

function Enquiries() {
  return <div className={styles.enquiries}><h1>Website enquiries</h1><p>From the “Begin Your Journey With Us” form and newsletter sign-ups on the home page.</p><section className={styles.tableCard} aria-label="Website enquiries"><div className={styles.tableWrap}><table><thead><tr><th>RECEIVED</th><th>TYPE</th><th>NAME</th><th>CONTACT</th><th>CITY</th><th>ADDRESS</th></tr></thead></table></div><p className={styles.empty}>Enquiry records are not connected to this dashboard yet.</p></section></div>
}

export function AdminDashboard({ applications, accounts, errors, email, view }: { applications: NexwikApplicationSummary[]; accounts: MerchantAccountSummary[]; errors: string[]; email: string; view: View }) {
  const [light, setLight] = useState(false)
  return <div className={`${styles.shell} ${light ? styles.light : ''} font-sans`}><Sidebar view={view} email={email} toggleTheme={() => setLight((value) => !value)} /><main className={styles.main}>{view === 'dashboard' || view === 'bank-changes' ? <Dashboard applications={applications} accounts={accounts} errors={errors} bankChanges={view === 'bank-changes'} /> : view === 'enquiries' ? <Enquiries /> : <AdminTools view={view} />}</main></div>
}

export type AdminView = View
