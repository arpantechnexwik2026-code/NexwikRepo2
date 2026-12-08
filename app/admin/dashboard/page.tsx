import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getAuthorizedAdmin } from '@/lib/admin-auth'
import { listMerchantAccounts, listMerchantApplications, listNexwikApplications } from '@/lib/nexwik-admin-data'
import { AdminDashboard, type AdminView } from './view'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Nexwik Onboarding Admin', robots: { index: false, follow: false } }

const views: AdminView[] = ['dashboard', 'bank-changes', 'enquiries', 'statement-splitter', 'pending-recon', 'bank-consolidator']

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  let admin
  try { admin = await getAuthorizedAdmin(await headers()) } catch { throw new Error('Administrator authentication is temporarily unavailable.') }
  if (!admin) redirect('/admin')
  const [merchantApplications, legacyApplications, merchantAccounts] = await Promise.allSettled([
    listMerchantApplications(), listNexwikApplications(), listMerchantAccounts(),
  ])
  const applications = [
    ...(merchantApplications.status === 'fulfilled' ? merchantApplications.value : []),
    ...(legacyApplications.status === 'fulfilled' ? legacyApplications.value : []),
  ]
  const errors = [
    ...(merchantApplications.status === 'rejected' ? ['Current applications'] : []),
    ...(legacyApplications.status === 'rejected' ? ['Legacy applications'] : []),
    ...(merchantAccounts.status === 'rejected' ? ['Merchant accounts'] : []),
  ]
  const requestedView = (await searchParams).view
  const view = views.find((item) => item === requestedView) ?? 'dashboard'
  return <AdminDashboard applications={applications} accounts={merchantAccounts.status === 'fulfilled' ? merchantAccounts.value : []} errors={errors} email={admin.name} view={view} />
}
