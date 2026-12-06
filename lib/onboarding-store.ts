import { randomUUID } from 'node:crypto'
import type { Collection, Document } from 'mongodb'
import entityConfig from '../public/mirror/config.json'
import { getMongoDb } from './mongodb'

const STEPS = [
  { key: 'home', label: 'To-do' },
  { key: 'business', label: 'Business' },
  { key: 'documents', label: 'Entity documents' },
  { key: 'bank', label: 'Bank account' },
  { key: 'kyc', label: 'People & KYC' },
  { key: 'usecases', label: 'Use cases' },
  { key: 'declarations', label: 'Declarations' },
  { key: 'submit', label: 'Review & submit' },
  { key: 'agreement', label: 'Agreement' },
]

const USE_CASES = [
  { key: 'merchant_settlements', label: 'Receive settlements for sales' },
  { key: 'vendor_payouts', label: 'Pay vendors or suppliers' },
  { key: 'utility_bills', label: 'Utility bill payment settlements' },
  { key: 'customer_refunds', label: 'Refund customers' },
  { key: 'salary_payroll', label: 'Salary and payroll' },
]

const BUSINESS_FIELDS = [
  'legal_name', 'trade_name', 'pan', 'reg_no', 'gstin', 'address', 'website',
  'maps_link', 'nature', 'years', 'description', 'turnover', 'monthly_volume',
  'ticket_avg', 'ticket_min', 'ticket_max',
]
const BANK_FIELDS = ['holder', 'account', 'ifsc', 'bank_name', 'branch', 'cheque_no', 'consent']
const PERSON_FIELDS = [
  'name', 'role', 'designation', 'pan', 'din', 'dob', 'mobile', 'email',
  'aadhaar4', 'is_signatory', 'is_ubo', 'ubo_pct', 'source',
]
const EXTRA_BANK_FIELDS = ['holder', 'account', 'ifsc', 'bank_name', 'branch', 'cheque_no']
const MAX_EXTRA_BANKS = 10

export interface OnboardingDocument {
  id: string
  slot: string
  name: string
  size: number
  contentType: string
  publicId: string
  format: string
  resourceType: 'raw'
  uploadedAt: Date
  review_status: 'pending' | 'rejected' | 'approved'
  parse_status: 'done' | 'failed'
  parsed: { fields: Record<string, string>; text?: string; pageCount?: number; truncated?: boolean }
}

interface ApplicationData {
  account: { name: string; email: string }
  business: Record<string, unknown>
  bank: Record<string, unknown>
  persons: Record<string, unknown>[]
  extra_banks: Record<string, unknown>[]
  use_cases: Record<string, unknown>
  acks: Record<string, boolean>
  board: Record<string, unknown>
  bank_changes: Record<string, unknown>[]
  [key: string]: unknown
}

interface Application extends Document {
  _id: string
  ownerEmail: string
  entityKey: string
  entityLabel: string
  status: string
  createdAt: Date
  updatedAt: Date
  submittedAt?: Date
  data: ApplicationData
  docs: OnboardingDocument[]
}

interface User {
  email: string
  name: string
  entityType: string
}

interface Slot {
  slot: string
  key: string
  label: string
  section: string
  required: boolean
  hint?: string
  accept?: 'image'
  person?: string
  bank?: string
  change?: string
  either?: string
  multi?: boolean
  editable?: boolean
}

let applicationsPromise: Promise<Collection<Application>> | undefined

export class OnboardingError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
    this.name = 'OnboardingError'
  }
}

export function isSupportedEntityType(key: string): boolean {
  return entityConfig.entityTypes.some((item) => item.key === key)
}

async function getApplications(): Promise<Collection<Application>> {
  applicationsPromise ??= (async () => {
    const collection = (await getMongoDb()).collection<Application>('merchant_applications')
    await collection.createIndex({ ownerEmail: 1 }, { unique: true })
    return collection
  })()

  try {
    return await applicationsPromise
  } catch (error) {
    applicationsPromise = undefined
    throw error
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown, maxLength = 1000): string {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  return String(value).trim().slice(0, maxLength)
}

function groupFor(key: string): string {
  if (['pvt_ltd', 'public_ltd', 'opc'].includes(key)) return 'company'
  if (key === 'llp') return 'llp'
  if (key === 'partnership') return 'partnership'
  return 'proprietorship'
}

function roleFor(group: string): string {
  if (group === 'company') return 'Director'
  if (group === 'llp') return 'Designated Partner'
  if (group === 'partnership') return 'Partner'
  return 'Proprietor'
}

function makeDefaultData(user: User, group: string): ApplicationData {
  const person = group === 'proprietorship'
    ? [{
        id: randomUUID(),
        name: user.name,
        role: 'Proprietor',
        designation: 'Proprietor',
        is_signatory: true,
        source: 'Entered by you',
      }]
    : []

  return {
    account: { name: user.name, email: user.email },
    business: {},
    bank: {},
    persons: person,
    extra_banks: [],
    use_cases: {},
    acks: {},
    board: {},
    bank_changes: [],
  }
}

export async function getOrCreateApplication(user: User): Promise<Application> {
  const entity = entityConfig.entityTypes.find((item) => item.key === user.entityType)
  if (!entity) throw new OnboardingError('The account has an unsupported business entity type.', 400)

  const collection = await getApplications()
  const now = new Date()
  const group = groupFor(entity.key)
  const id = randomUUID()
  try {
    await collection.updateOne(
      { ownerEmail: user.email },
      {
        $setOnInsert: {
          _id: id,
          ownerEmail: user.email,
          entityKey: entity.key,
          entityLabel: entity.label,
          status: 'draft',
          createdAt: now,
          updatedAt: now,
          data: makeDefaultData(user, group),
          docs: [],
        },
      },
      { upsert: true },
    )
  } catch (error) {
    if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 11000)) {
      throw error
    }
  }

  const application = await collection.findOne({ ownerEmail: user.email })
  if (!application) throw new OnboardingError('Could not load the onboarding application.', 503)
  return application
}

function slug(label: string, index: number): string {
  const value = label.toLowerCase()
  if (value.includes('incorporation')) return 'coi'
  if (value.includes('pan card') && !value.includes('each')) return 'pan_entity'
  if (value.includes('gst')) return 'gst'
  if (value.includes('memorandum')) return 'moa'
  if (value.includes('articles of association')) return 'aoa'
  if (value.includes('mca master')) return 'mca'
  if (value.includes('llp agreement')) return 'llp_agreement'
  if (value.includes('contribution') || value.includes('ubo declaration')) return 'ubo_declaration'
  if (value.includes('partnership deed')) return 'partnership_deed'
  if (value.includes('firm registration')) return 'firm_registration'
  if (value.includes('shop & establishment') || value.includes('trade licence')) return 'shop_licence'
  if (value.includes('address proof')) return 'address_proof'
  if (value.includes('photograph')) return index === 0 ? 'photos_outside' : 'photos_inside'
  if (value.includes('annexure 1')) return 'ann1'
  if (value.includes('annexure 2')) return 'ann2'
  if (value.includes('annexure 3')) return 'ann3'
  if (value.includes('annexure 4')) return 'ann4'
  return value.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || `document_${index + 1}`
}

function buildSlots(application: Application): Slot[] {
  const entity = entityConfig.entityTypes.find((item) => item.key === application.entityKey)
  if (!entity) throw new OnboardingError('The onboarding entity configuration is missing.', 503)

  const group = groupFor(entity.key)
  const slots: Slot[] = []
  for (const [index, label] of entity.needs.entity.entries()) {
    slots.push({
      slot: slug(label, index),
      key: slug(label, index),
      label,
      section: 'documents',
      required: !/\(if applicable\)|\(if registered\)/i.test(label),
    })
  }

  const photos = entity.needs.business.some((label) => label.toLowerCase().includes('photograph'))
  if (photos) {
    slots.push(
      { slot: 'photos_outside', key: 'photos', label: 'Outside photo', section: 'documents', required: true, accept: 'image' },
      { slot: 'photos_inside', key: 'photos', label: 'Inside photo', section: 'documents', required: true, accept: 'image' },
    )
  }

  slots.push(
    { slot: 'cheque', key: 'cheque', label: 'Cancelled cheque', section: 'bank', required: true, either: 'primary-bank-proof' },
    { slot: 'statement', key: 'statement', label: 'Bank statement', section: 'bank', required: true, either: 'primary-bank-proof' },
  )

  for (const person of application.data.persons) {
    const personId = text(person.id, 80)
    if (!personId) continue
    slots.push(
      { slot: `pan-${personId}`, key: 'pan', label: `PAN — ${text(person.name, 100) || roleFor(group)}`, section: 'kyc', required: true, person: personId },
      { slot: `aadhaar-${personId}`, key: 'aadhaar', label: `Masked Aadhaar — ${text(person.name, 100) || roleFor(group)}`, section: 'kyc', required: true, person: personId },
    )
    if (group === 'proprietorship') {
      slots.push({
        slot: `photo-${personId}`,
        key: 'photo',
        label: 'Passport-size photograph',
        section: 'kyc',
        required: true,
        accept: 'image',
        person: personId,
      })
    }
  }

  for (const label of entity.needs.forms) {
    const key = slug(label, 0)
    slots.push({
      slot: key,
      key,
      label,
      section: 'declarations',
      required: true,
      multi: false,
    })
  }

  for (const bank of application.data.extra_banks) {
    const bankId = text(bank.id, 80)
    if (!bankId) continue
    slots.push(
      { slot: `cheque-${bankId}`, key: 'cheque', label: 'Cancelled cheque', section: 'bank', required: true, bank: bankId, either: `bank-proof-${bankId}` },
      { slot: `statement-${bankId}`, key: 'statement', label: 'Bank statement', section: 'bank', required: true, bank: bankId, either: `bank-proof-${bankId}` },
    )
  }

  for (const change of application.data.bank_changes) {
    const changeId = text(change.id, 80)
    if (!changeId || !['draft', 'changes_requested'].includes(text(change.status))) continue
    const accounts = Array.isArray(change.add) ? change.add.filter(isRecord) : []
    for (const account of accounts) {
      const bankId = text(account.id, 80)
      if (!bankId) continue
      slots.push(
        { slot: `change-${changeId}-cheque-${bankId}`, key: 'cheque', label: 'Cancelled cheque', section: 'bank', required: true, bank: bankId, change: changeId, either: `change-bank-proof-${bankId}` },
        { slot: `change-${changeId}-statement-${bankId}`, key: 'statement', label: 'Bank statement', section: 'bank', required: true, bank: bankId, change: changeId, either: `change-bank-proof-${bankId}` },
      )
    }
  }

  return slots
}

function hasDocument(application: Application, slot: string): boolean {
  return application.docs.some((document) => document.slot === slot && document.review_status !== 'rejected')
}

interface Fix {
  type: string
  step: string
  label: string
  section?: string
  key?: string
  person?: string
  slot?: string
  bank?: string
}

function getMissing(application: Application, slots: Slot[]): Record<string, string[]> {
  const missing: Record<string, string[]> = Object.fromEntries(STEPS.map((step) => [step.key, []]))
  const business = application.data.business
  const bank = application.data.bank
  const requiredBusiness = [
    ['legal_name', 'Legal business name'],
    ['pan', 'Business PAN'],
    ['address', 'Business address'],
    ['nature', 'Nature of business'],
  ]
  for (const [key, label] of requiredBusiness) {
    if (!text(business[key])) missing.business.push(label)
  }
  const entity = entityConfig.entityTypes.find((item) => item.key === application.entityKey)
  if (entity && groupFor(entity.key) !== 'proprietorship' && !text(business.reg_no)) {
    missing.business.push(entity.key === 'llp' ? 'LLPIN' : 'Registration number')
  }
  if (text(business.pan) && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(text(business.pan).toUpperCase())) {
    missing.business.push('Business PAN format needs checking')
  }

  const documentSlots = slots.filter((slot) => slot.section === 'documents' && slot.required)
  for (const slot of documentSlots) {
    if (!hasDocument(application, slot.slot)) missing.documents.push(slot.label)
  }

  if (!text(bank.holder)) missing.bank.push('Account holder name')
  if (!text(bank.account)) missing.bank.push('Account number')
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(text(bank.ifsc).toUpperCase())) missing.bank.push('Valid IFSC')
  if (!bank.consent_at) missing.bank.push('Bank verification consent')
  const primaryProof = slots.filter((slot) => slot.either === 'primary-bank-proof')
  if (!primaryProof.some((slot) => hasDocument(application, slot.slot))) {
    missing.bank.push('Cancelled cheque or bank statement')
  }
  for (const extra of application.data.extra_banks) {
    const bankId = text(extra.id, 80)
    if (!text(extra.holder)) missing.bank.push(`Account ${bankId}: account holder name`)
    if (!text(extra.account)) missing.bank.push(`Account ${bankId}: account number`)
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(text(extra.ifsc).toUpperCase())) missing.bank.push(`Account ${bankId}: valid IFSC`)
    const proofSlots = slots.filter((slot) => slot.either === `bank-proof-${bankId}`)
    if (proofSlots.length && !proofSlots.some((slot) => hasDocument(application, slot.slot))) {
      missing.bank.push(`Account ${bankId}: cancelled cheque or bank statement`)
    }
  }

  if (!application.data.persons.length) missing.kyc.push(`Add at least one ${roleFor(groupFor(application.entityKey)).toLowerCase()}`)
  for (const person of application.data.persons) {
    const personId = text(person.id, 80)
    if (!text(person.name)) missing.kyc.push('Person full name')
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(text(person.pan).toUpperCase())) missing.kyc.push(`${text(person.name) || 'Person'}: valid PAN`)
    for (const slot of slots.filter((item) => item.section === 'kyc' && item.person === personId && item.required)) {
      if (!hasDocument(application, slot.slot)) missing.kyc.push(slot.label)
    }
  }
  if (!application.data.persons.some((person) => person.is_signatory === true)) {
    missing.kyc.push('Choose an authorised signatory')
  }

  const useCases = Object.entries(application.data.use_cases).some(
    ([key, value]) => key !== 'other_text' && value === true,
  ) || Boolean(text(application.data.use_cases.other_text))
  if (!useCases) missing.usecases.push('Select at least one use case')

  for (const slot of slots.filter((item) => item.section === 'declarations' && item.required)) {
    if (!hasDocument(application, slot.slot)) missing.declarations.push(`${slot.label} — signed and uploaded`)
  }

  return missing
}

function getFixes(application: Application, slots: Slot[], missing: Record<string, string[]>): Fix[] {
  const fixes: Fix[] = []
  const addField = (section: string, key: string, label: string) => {
    fixes.push({ type: 'field', step: section, section, key, label })
  }
  const business = application.data.business
  if (!text(business.legal_name)) addField('business', 'legal_name', 'Enter the legal business name.')
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(text(business.pan).toUpperCase())) {
    addField('business', 'pan', 'Enter a valid business PAN.')
  }
  if (!text(business.address)) addField('business', 'address', 'Enter the business address.')
  if (!text(business.nature)) addField('business', 'nature', 'Describe the nature of the business.')
  if (missing.business.some((item) => item.includes('Registration number') || item === 'LLPIN')) {
    addField('business', 'reg_no', 'Enter the registration number.')
  }
  for (const slot of slots.filter((item) => item.section === 'documents' && item.required && !hasDocument(application, item.slot))) {
    fixes.push({ type: 'slot', step: 'documents', slot: slot.slot, label: `Upload ${slot.label}.` })
  }
  for (const [key, label] of [['holder', 'Enter the bank account holder name.'], ['account', 'Enter the bank account number.'], ['ifsc', 'Enter a valid IFSC.']] as const) {
    if (key === 'ifsc' ? !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(text(application.data.bank[key]).toUpperCase()) : !text(application.data.bank[key])) {
      addField('bank', key, label)
    }
  }
  if (!application.data.bank.consent_at) fixes.push({ type: 'consent', step: 'bank', label: 'Give consent to verify the bank account.' })
  const primaryProof = slots.filter((slot) => slot.either === 'primary-bank-proof')
  if (!primaryProof.some((slot) => hasDocument(application, slot.slot))) {
    fixes.push({ type: 'slot', step: 'bank', slot: 'cheque', label: 'Upload a cancelled cheque or bank statement.' })
  }
  for (const extra of application.data.extra_banks) {
    const bankId = text(extra.id, 80)
    for (const key of ['holder', 'account', 'ifsc']) {
      const invalid = key === 'ifsc'
        ? !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(text(extra[key]).toUpperCase())
        : !text(extra[key])
      if (invalid) {
        fixes.push({
          type: 'xbank',
          step: 'bank',
          bank: bankId,
          key,
          label: `Enter ${key === 'ifsc' ? 'a valid IFSC' : `the account ${key}`}.`,
        })
      }
    }
    const proofSlots = slots.filter((slot) => slot.either === `bank-proof-${bankId}`)
    if (proofSlots.length && !proofSlots.some((slot) => hasDocument(application, slot.slot))) {
      fixes.push({
        type: 'slot',
        step: 'bank',
        slot: proofSlots[0].slot,
        bank: bankId,
        label: 'Upload a cancelled cheque or bank statement for this account.',
      })
    }
  }
  for (const person of application.data.persons) {
    const personId = text(person.id, 80)
    if (!text(person.name)) fixes.push({ type: 'person', step: 'kyc', person: personId, key: 'name', label: 'Enter the person’s name.' })
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(text(person.pan).toUpperCase())) {
      fixes.push({ type: 'person', step: 'kyc', person: personId, key: 'pan', label: 'Enter a valid PAN.' })
    }
    for (const slot of slots.filter((item) => item.section === 'kyc' && item.person === personId && item.required && !hasDocument(application, item.slot))) {
      fixes.push({ type: 'slot', step: 'kyc', slot: slot.slot, person: personId, label: `Upload ${slot.label}.` })
    }
  }
  if (!application.data.persons.length) {
    fixes.push({
      type: 'note',
      step: 'kyc',
      label: `Add at least one ${roleFor(groupFor(application.entityKey)).toLowerCase()}.`,
    })
  }
  if (!application.data.persons.some((person) => person.is_signatory === true)) {
    fixes.push({ type: 'signatory', step: 'kyc', label: 'Choose an authorised signatory.' })
  }
  if (missing.usecases.length) fixes.push({ type: 'usecases', step: 'usecases', label: missing.usecases[0] })
  for (const slot of slots.filter((item) => item.section === 'declarations' && item.required && !hasDocument(application, item.slot))) {
    fixes.push({ type: 'slot', step: 'declarations', slot: slot.slot, label: `Upload the signed ${slot.label}.` })
  }
  return fixes
}

export async function getApplicationForUser(email: string): Promise<Application> {
  const application = await (await getApplications()).findOne({ ownerEmail: email })
  if (!application) throw new OnboardingError('The onboarding application could not be found.', 404)
  return application
}

export async function updateApplicationData(
  email: string,
  section: string,
  input: Record<string, unknown>,
): Promise<Application> {
  const collection = await getApplications()
  const application = await collection.findOne({ ownerEmail: email })
  if (!application) throw new OnboardingError('The onboarding application could not be found.', 404)
  if (!['draft', 'changes_requested'].includes(application.status)) {
    throw new OnboardingError('This application is locked while it is under review.', 409)
  }

  let value: Record<string, unknown> | Record<string, unknown>[]
  if (section === 'business') {
    const businessData: Record<string, unknown> = Object.fromEntries(
      BUSINESS_FIELDS.filter((key) => key in input).map((key) => [key, text(input[key], 2000)]),
    )
    for (const contactKey of ['contact_tech', 'contact_compliance']) {
      const nested = isRecord(input[contactKey]) ? input[contactKey] : {}
      const contact: Record<string, string> = {}
      for (const field of ['name', 'mobile', 'email']) {
        const flatKey = `${contactKey}.${field}`
        const fieldValue = flatKey in input ? input[flatKey] : nested[field]
        if (fieldValue !== undefined) contact[field] = text(fieldValue, 254)
      }
      if (Object.keys(contact).length) businessData[contactKey] = contact
    }
    value = businessData
  } else if (section === 'bank') {
    const bankData = Object.fromEntries(BANK_FIELDS.filter((key) => key in input && key !== 'consent').map((key) => [key, text(input[key], 500)]))
    if (input.consent === true) bankData.consent_at = new Date().toISOString()
    else if (input.consent === false) bankData.consent_at = ''
    value = bankData
  } else if (section === 'persons') {
    if (!Array.isArray(input.persons)) throw new OnboardingError('The people list must be an array.')
    if (input.persons.length > 50) throw new OnboardingError('A maximum of 50 people can be added.')
    value = input.persons.filter(isRecord).map((person) => {
      const cleanPerson: Record<string, unknown> = {
        id: text(person.id, 80) || randomUUID(),
      }
      for (const key of PERSON_FIELDS) {
        if (!(key in person)) continue
        cleanPerson[key] = ['is_signatory', 'is_ubo'].includes(key)
          ? person[key] === true
          : text(person[key], key === 'source' ? 100 : 500)
      }
      if (!cleanPerson.role) cleanPerson.role = roleFor(groupFor(application.entityKey))
      if (!cleanPerson.designation) cleanPerson.designation = cleanPerson.role
      return cleanPerson
    })
    const people = value as Record<string, unknown>[]
    const signatory = people.find((person) => person.is_signatory === true)
    if (signatory) for (const person of people) person.is_signatory = person.id === signatory.id
    if (groupFor(application.entityKey) === 'proprietorship') {
      if (!people.length) throw new OnboardingError('A proprietor must be listed.')
      people[0].is_signatory = true
    }
  } else if (section === 'extra_banks') {
    if (!Array.isArray(input.extra_banks)) throw new OnboardingError('The additional bank accounts must be an array.')
    if (input.extra_banks.length > MAX_EXTRA_BANKS) throw new OnboardingError(`You can add up to ${MAX_EXTRA_BANKS} additional accounts.`)
    value = input.extra_banks.filter(isRecord).map((bank) => {
      const result: Record<string, unknown> = { id: text(bank.id, 80) || randomUUID() }
      for (const key of EXTRA_BANK_FIELDS) if (key in bank) result[key] = text(bank[key], 500)
      return result
    })
  } else if (section === 'use_cases') {
    const validKeys = [...USE_CASES.map((item) => item.key), 'other_text']
    value = Object.fromEntries(validKeys.filter((key) => key in input).map((key) => [
      key,
      key === 'other_text' ? text(input[key], 500) : input[key] === true,
    ]))
  } else if (section === 'board') {
    value = {
      date: text(input.date, 30),
      place: text(input.place, 100),
    }
  } else if (section === 'acks') {
    value = Object.fromEntries(Object.keys(application.data.acks || {}).map((key) => [key, false]))
    for (const key of Object.keys(input).slice(0, 20)) {
      if (/^[a-z0-9_-]{1,60}$/i.test(key)) (value as Record<string, unknown>)[key] = input[key] === true
    }
  } else {
    throw new OnboardingError(`Unsupported onboarding section: ${section}.`, 404)
  }

  const dataPath = section === 'extra_banks' ? 'extra_banks' : section === 'use_cases' ? 'use_cases' : section
  if (['business', 'bank', 'use_cases', 'acks'].includes(section)) {
    const previous = section === 'use_cases'
      ? application.data.use_cases
      : section === 'acks'
        ? application.data.acks
        : application.data[section]
    value = { ...(isRecord(previous) ? previous : {}), ...(value as Record<string, unknown>) }
  }
  const update = section === 'acks'
    ? { [`data.${dataPath}`]: value }
    : section === 'persons'
      ? { 'data.persons': value }
      : section === 'extra_banks'
        ? { 'data.extra_banks': value }
        : section === 'use_cases'
          ? { 'data.use_cases': value }
          : { [`data.${dataPath}`]: value }

  await collection.updateOne(
    { ownerEmail: email },
    { $set: { ...update, updatedAt: new Date() } },
  )
  return getApplicationForUser(email)
}

export function toOnboardingResponse(application: Application) {
  const slots = buildSlots(application)
  const missing = getMissing(application, slots)
  const fixes = getFixes(application, slots, missing)
  const group = groupFor(application.entityKey)
  const entity = entityConfig.entityTypes.find((item) => item.key === application.entityKey)
  const data = {
    ...application.data,
    submitted_at: application.submittedAt?.toISOString() || null,
  }
  const docs = application.docs.map((document) => ({
    id: document.id,
    slot: document.slot,
    name: document.name,
    size: document.size,
    content_type: document.contentType,
    uploaded_at: document.uploadedAt.toISOString(),
    review_status: document.review_status,
    parse_status: document.parse_status,
    parsed: document.parsed,
  }))

  return {
    id: application._id,
    status: application.status,
    entity: {
      key: application.entityKey,
      label: application.entityLabel,
      group,
      regLabel: group === 'company' ? 'CIN' : group === 'llp' ? 'LLPIN' : '',
    },
    personRole: roleFor(group),
    steps: STEPS,
    slots,
    docs,
    data,
    missing,
    fixes,
    checks: [],
    useCases: USE_CASES,
    acknowledgements: [],
    accuracyAck: 'Please check every detail against your original documents before submitting.',
    statementMonths: 12,
    bankChange: bankChangeStatus(application),
    staff: null,
  }
}

export function getSlots(application: Application): Slot[] {
  return buildSlots(application)
}

function bankChangeStatus(application: Application) {
  const active = application.data.bank_changes.find((change) =>
    ['draft', 'changes_requested'].includes(text(change.status)),
  )
  const missing: string[] = []
  if (active) {
    const accounts = Array.isArray(active.add) ? active.add.filter(isRecord) : []
    for (const account of accounts) {
      const bankId = text(account.id, 80)
      if (!text(account.holder)) missing.push(`Account ${bankId}: account holder name`)
      if (!text(account.account)) missing.push(`Account ${bankId}: account number`)
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(text(account.ifsc).toUpperCase())) missing.push(`Account ${bankId}: valid IFSC`)
      const proofSlots = buildSlots(application).filter((slot) => slot.either === `change-bank-proof-${bankId}`)
      if (!proofSlots.some((slot) => hasDocument(application, slot.slot))) {
        missing.push(`Account ${bankId}: cancelled cheque or bank statement`)
      }
    }
    if (!accounts.length && !(Array.isArray(active.remove) && active.remove.length)) {
      missing.push('Add an account or select one to remove')
    }
  }
  return { maxExtra: MAX_EXTRA_BANKS, checks: [], missing }
}

function activeBankChange(application: Application) {
  return application.data.bank_changes.find((change) =>
    ['draft', 'submitted', 'changes_requested', 'approved', 'esign_sent'].includes(text(change.status)),
  )
}

async function saveBankChanges(email: string, changes: Record<string, unknown>[]) {
  await (await getApplications()).updateOne(
    { ownerEmail: email },
    { $set: { 'data.bank_changes': changes, updatedAt: new Date() } },
  )
  return getApplicationForUser(email)
}

export async function createBankChange(email: string): Promise<Application> {
  const application = await getApplicationForUser(email)
  if (!['approved', 'esign_sent', 'signed'].includes(application.status)) {
    throw new OnboardingError('Bank account changes are available after your onboarding agreement is approved.', 409)
  }
  if (activeBankChange(application)) throw new OnboardingError('There is already an open bank account change request.', 409)
  const changes = [...application.data.bank_changes, {
    id: randomUUID(),
    status: 'draft',
    add: [],
    remove: [],
    created_at: new Date().toISOString(),
  }]
  return saveBankChanges(email, changes)
}

export async function updateBankChange(
  email: string,
  changeId: string,
  input: Record<string, unknown>,
): Promise<Application> {
  const application = await getApplicationForUser(email)
  const change = application.data.bank_changes.find((item) => item.id === changeId)
  if (!change || !['draft', 'changes_requested'].includes(text(change.status))) {
    throw new OnboardingError('This bank account change is not editable.', 409)
  }

  const requestedAccounts = Array.isArray(input.add) ? input.add.filter(isRecord) : []
  if (requestedAccounts.length > MAX_EXTRA_BANKS) {
    throw new OnboardingError(`You can add up to ${MAX_EXTRA_BANKS} accounts in one change request.`)
  }
  const previousAccounts = Array.isArray(change.add) ? change.add.filter(isRecord) : []
  const add = requestedAccounts.map((account) => {
    const id = text(account.id, 80) || randomUUID()
    const previous = previousAccounts.find((item) => item.id === id) || {}
    const result: Record<string, unknown> = { ...previous, id }
    for (const key of EXTRA_BANK_FIELDS) {
      if (key in account) result[key] = text(account[key], 500)
    }
    return result
  })
  if (new Set(add.map((account) => account.id)).size !== add.length) {
    throw new OnboardingError('Each new bank account must have a unique identifier.')
  }

  const existingExtraIds = new Set(application.data.extra_banks.map((account) => text(account.id, 80)))
  const remove = Array.isArray(input.remove)
    ? [...new Set(input.remove.filter((id): id is string => typeof id === 'string' && existingExtraIds.has(id)))]
    : []
  if (application.data.extra_banks.length - remove.length + add.length > MAX_EXTRA_BANKS) {
    throw new OnboardingError(`You can have at most ${MAX_EXTRA_BANKS} additional bank accounts.`)
  }
  const replacement = { ...change, add, remove }
  const changes = application.data.bank_changes.map((item) => item.id === changeId ? replacement : item)
  return saveBankChanges(email, changes)
}

export async function submitBankChange(
  email: string,
  changeId: string,
  confirmed: boolean,
): Promise<Application> {
  const application = await getApplicationForUser(email)
  const change = application.data.bank_changes.find((item) => item.id === changeId)
  if (!change || !['draft', 'changes_requested'].includes(text(change.status))) {
    throw new OnboardingError('This bank account change cannot be submitted.', 409)
  }
  if (!confirmed) throw new OnboardingError('Confirm the bank account declarations before submitting.')

  const missing = bankChangeStatus({ ...application, data: { ...application.data, bank_changes: [change] } }).missing
  if (missing.length) throw new OnboardingError(`Complete the requested changes first: ${missing.slice(0, 5).join('; ')}.`)

  const changes = application.data.bank_changes.map((item) => item.id === changeId
    ? { ...item, status: 'submitted', submitted_at: new Date().toISOString() }
    : item)
  return saveBankChanges(email, changes)
}

export async function cancelBankChange(email: string, changeId: string): Promise<Application> {
  const application = await getApplicationForUser(email)
  const change = application.data.bank_changes.find((item) => item.id === changeId)
  if (!change || !['draft', 'submitted', 'changes_requested'].includes(text(change.status))) {
    throw new OnboardingError('This bank account change cannot be cancelled.', 409)
  }
  const changes = application.data.bank_changes.map((item) => item.id === changeId
    ? { ...item, status: 'cancelled', cancelled_at: new Date().toISOString() }
    : item)
  return saveBankChanges(email, changes)
}

export async function addDocument(email: string, document: OnboardingDocument): Promise<Application> {
  const collection = await getApplications()
  const application = await collection.findOne({ ownerEmail: email })
  if (!application) throw new OnboardingError('The onboarding application could not be found.', 404)
  const slot = buildSlots(application).find((item) => item.slot === document.slot)
  const editableChange = slot?.change && application.data.bank_changes.some((change) =>
    change.id === slot.change && ['draft', 'changes_requested'].includes(text(change.status)),
  )
  if (!['draft', 'changes_requested'].includes(application.status) && !editableChange) {
    throw new OnboardingError('This application is locked while it is under review.', 409)
  }
  if (!slot) {
    throw new OnboardingError('The selected document slot is not part of this application.')
  }
  await collection.updateOne(
    { _id: application._id, ownerEmail: email },
    [{
      $set: {
        docs: { $concatArrays: [{ $ifNull: ['$docs', []] }, [document]] },
        updatedAt: new Date(),
      },
    }],
  )
  return getApplicationForUser(email)
}

export async function applyDocumentPrefill(email: string, documentId: string): Promise<string[]> {
  const collection = await getApplications()
  const application = await collection.findOne({ ownerEmail: email })
  if (!application) throw new OnboardingError('The onboarding application could not be found.', 404)

  const document = application.docs.find((item) => item.id === documentId)
  if (!document) throw new OnboardingError('The document was not found.', 404)
  const slot = buildSlots(application).find((item) => item.slot === document.slot)
  if (!slot) throw new OnboardingError('The selected document slot is not part of this application.', 404)

  const editableChange = slot.change && application.data.bank_changes.some((change) =>
    change.id === slot.change && ['draft', 'changes_requested'].includes(text(change.status)),
  )
  if (!['draft', 'changes_requested'].includes(application.status) && !editableChange) {
    throw new OnboardingError('This application is locked while it is under review.', 409)
  }

  const fields = document.parsed?.fields || {}
  let target: Record<string, unknown> | undefined
  let targetPath = ''
  let mapping: Record<string, string> = {}

  if (slot.section === 'documents') {
    target = application.data.business
    targetPath = 'data.business'
    mapping = { legal_name: 'legal_name', trade_name: 'trade_name', pan: 'pan', reg_no: 'reg_no', gstin: 'gstin', address: 'address' }
  } else if (slot.section === 'kyc' && slot.person) {
    const personIndex = application.data.persons.findIndex((person) => person.id === slot.person)
    if (personIndex >= 0) {
      target = application.data.persons[personIndex]
      targetPath = `data.persons.${personIndex}`
      mapping = { person_name: 'name', pan: 'pan', dob: 'dob', mobile: 'mobile', email: 'email' }
    }
  } else if (slot.section === 'bank') {
    mapping = { account_holder: 'holder', account: 'account', ifsc: 'ifsc', bank_name: 'bank_name', branch: 'branch', cheque_no: 'cheque_no' }
    if (slot.change && slot.bank) {
      const changeIndex = application.data.bank_changes.findIndex((change) => change.id === slot.change)
      const rawAccounts = changeIndex >= 0 && Array.isArray(application.data.bank_changes[changeIndex].add)
        ? application.data.bank_changes[changeIndex].add as unknown[]
        : []
      const accountIndex = rawAccounts.findIndex((account) => isRecord(account) && account.id === slot.bank)
      const account = rawAccounts[accountIndex]
      if (isRecord(account)) {
        target = account
        targetPath = `data.bank_changes.${changeIndex}.add.${accountIndex}`
      }
    } else if (slot.bank) {
      const accountIndex = application.data.extra_banks.findIndex((account) => account.id === slot.bank)
      if (accountIndex >= 0) {
        target = application.data.extra_banks[accountIndex]
        targetPath = `data.extra_banks.${accountIndex}`
      }
    } else {
      target = application.data.bank
      targetPath = 'data.bank'
    }
  }

  if (!target || !targetPath || !Object.keys(fields).length) return []

  const labels: Record<string, string> = {
    legal_name: 'Legal name', trade_name: 'Trade name', pan: 'PAN', reg_no: 'Registration number', gstin: 'GSTIN',
    address: 'Business address', name: 'Name', dob: 'Date of birth', mobile: 'Mobile', email: 'Email',
    holder: 'Account holder', account: 'Account number', ifsc: 'IFSC', bank_name: 'Bank name', branch: 'Branch', cheque_no: 'Cheque number',
  }
  const validators: Record<string, RegExp> = {
    pan: /^[A-Z]{5}\d{4}[A-Z]$/,
    gstin: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
    ifsc: /^[A-Z]{4}0[A-Z0-9]{6}$/,
    account: /^\d{9,18}$/,
    mobile: /^\d{10}$/,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    dob: /^\d{4}-\d{2}-\d{2}$/,
    cheque_no: /^[A-Z0-9-]{4,30}$/,
  }
  const updates: Record<string, unknown> = {}
  const filled: string[] = []

  for (const [sourceKey, targetKey] of Object.entries(mapping)) {
    const rawValue = fields[sourceKey]
    if (typeof rawValue !== 'string') continue
    const value = rawValue.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, targetKey === 'address' ? 300 : 160)
    if (!value || (validators[targetKey] && !validators[targetKey].test(value))) continue
    if (target[targetKey] !== null && target[targetKey] !== undefined && String(target[targetKey]).trim()) continue

    const fieldPath = `${targetPath}.${targetKey}`
    const blank = {
      $eq: [{
        $trim: {
          input: {
            $convert: {
              input: { $ifNull: [`$${fieldPath}`, ''] },
              to: 'string',
              onError: '',
              onNull: '',
            },
          },
        },
      }, ''],
    }
    updates[fieldPath] = { $cond: [blank, { $literal: value }, `$${fieldPath}`] }
    updates[`${targetPath}._source.${targetKey}`] = {
      $cond: [blank, { $literal: document.name.slice(0, 200) }, `$${targetPath}._source.${targetKey}`],
    }
    filled.push(labels[targetKey] || targetKey)
  }

  if (!filled.length) return []
  updates.updatedAt = new Date()
  await collection.updateOne(
    { _id: application._id, ownerEmail: email },
    [{ $set: updates }],
  )
  return filled
}

export async function removeDocument(email: string, documentId: string): Promise<OnboardingDocument> {
  const collection = await getApplications()
  const application = await collection.findOne({ ownerEmail: email })
  if (!application) throw new OnboardingError('The onboarding application could not be found.', 404)
  const document = application.docs.find((item) => item.id === documentId)
  if (!document) throw new OnboardingError('The document was not found.', 404)
  const slot = buildSlots(application).find((item) => item.slot === document.slot)
  const editableChange = slot?.change && application.data.bank_changes.some((change) =>
    change.id === slot.change && ['draft', 'changes_requested'].includes(text(change.status)),
  ) || application.data.bank_changes.some((change) =>
    document.slot.startsWith(`change-${text(change.id, 80)}-`) &&
    ['draft', 'changes_requested', 'cancelled'].includes(text(change.status)),
  )
  if (!['draft', 'changes_requested'].includes(application.status) && !editableChange) {
    throw new OnboardingError('This application is locked while it is under review.', 409)
  }
  await collection.updateOne(
    { _id: application._id, ownerEmail: email },
    [{
      $set: {
        docs: {
          $filter: {
            input: { $ifNull: ['$docs', []] },
            as: 'document',
            cond: { $ne: ['$$document.id', documentId] },
          },
        },
        updatedAt: new Date(),
      },
    }],
  )
  return document
}

export async function submitApplication(email: string, accuracyAck: boolean): Promise<Application> {
  const collection = await getApplications()
  const application = await collection.findOne({ ownerEmail: email })
  if (!application) throw new OnboardingError('The onboarding application could not be found.', 404)
  if (!['draft', 'changes_requested'].includes(application.status)) {
    throw new OnboardingError('This application has already been submitted.', 409)
  }
  if (!accuracyAck) throw new OnboardingError('Confirm that the details are correct before submitting.')

  const missing = getMissing(application, buildSlots(application))
  const incomplete = Object.entries(missing)
    .filter(([step]) => !['home', 'submit', 'agreement'].includes(step))
    .flatMap(([, items]) => items)
  if (incomplete.length) {
    throw new OnboardingError(`Complete the required items before submitting: ${incomplete.slice(0, 5).join('; ')}.`)
  }

  const now = new Date()
  await collection.updateOne(
    { _id: application._id, ownerEmail: email },
    {
      $set: {
        status: 'submitted',
        submittedAt: now,
        'data.submitted_at': now.toISOString(),
        updatedAt: now,
      },
    },
  )
  return getApplicationForUser(email)
}
