import 'server-only'

import { MongoClient, type Document } from 'mongodb'
import { getMongoDb } from '@/lib/mongodb'

interface LegacyApplication extends Document {
  application_id?: unknown
  email?: unknown
  current_step?: unknown
  company_information?: { companyName?: unknown; companyType?: unknown }
}

export interface NexwikApplicationSummary {
  id: string
  companyName: string
  email: string
  companyType: string
  currentStep: number | null
  status: string
}

export interface MerchantAccountSummary {
  email: string
  name: string
  entityType: string
}

interface MerchantApplication extends Document {
  _id: string
  ownerEmail?: unknown
  entityLabel?: unknown
  status?: unknown
  data?: { business?: { legal_name?: unknown; trade_name?: unknown } }
}

interface MerchantAccount extends Document {
  email?: unknown
  name?: unknown
  entityType?: unknown
}

declare global {
  var _nexwikAdminClientPromise: Promise<MongoClient> | undefined
}

let productionClientPromise: Promise<MongoClient> | undefined

function connect(uri: string): Promise<MongoClient> {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 })
  return client.connect().catch(async (error) => {
    await client.close()
    throw error
  })
}

async function getNexwikClient(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI_2?.trim()
  if (!uri) throw new Error('The Nexwik database connection is not configured.')

  if (process.env.NODE_ENV === 'development') {
    globalThis._nexwikAdminClientPromise ??= connect(uri)
    try {
      return await globalThis._nexwikAdminClientPromise
    } catch (error) {
      globalThis._nexwikAdminClientPromise = undefined
      throw error
    }
  }

  productionClientPromise ??= connect(uri)
  try {
    return await productionClientPromise
  } catch (error) {
    productionClientPromise = undefined
    throw error
  }
}

function safeText(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 200) : ''
}

export async function listNexwikApplications(): Promise<NexwikApplicationSummary[]> {
  const client = await getNexwikClient()
  const records = await client.db('nexwik').collection<LegacyApplication>('applications')
    .find({}, {
      projection: {
        _id: 0,
        application_id: 1,
        email: 1,
        current_step: 1,
        'company_information.companyName': 1,
        'company_information.companyType': 1,
      },
    })
    .limit(200)
    .toArray()

  return records.map((record) => ({
    id: safeText(record.application_id),
    companyName: safeText(record.company_information?.companyName),
    email: safeText(record.email),
    companyType: safeText(record.company_information?.companyType),
    currentStep: typeof record.current_step === 'number' && Number.isFinite(record.current_step)
      ? record.current_step
      : null,
    status: '',
  }))
}

export async function listMerchantApplications(): Promise<NexwikApplicationSummary[]> {
  const db = await getMongoDb()
  const records = await db.collection<MerchantApplication>('merchant_applications')
    .find({}, { projection: { _id: 1, ownerEmail: 1, entityLabel: 1, status: 1, 'data.business.legal_name': 1, 'data.business.trade_name': 1 } })
    .sort({ updatedAt: -1 })
    .limit(200)
    .toArray()

  return records.map((record) => ({
    id: safeText(record._id),
    companyName: safeText(record.data?.business?.legal_name) || safeText(record.data?.business?.trade_name),
    email: safeText(record.ownerEmail),
    companyType: safeText(record.entityLabel),
    currentStep: null,
    status: safeText(record.status),
  }))
}

export async function listMerchantAccounts(): Promise<MerchantAccountSummary[]> {
  const db = await getMongoDb()
  const records = await db.collection<MerchantAccount>('auth_users')
    .find({}, { projection: { _id: 0, email: 1, name: 1, entityType: 1 } })
    .sort({ createdAt: -1 })
    .limit(200)
    .toArray()

  return records.map((record) => ({
    email: safeText(record.email),
    name: safeText(record.name),
    entityType: safeText(record.entityType),
  }))
}
