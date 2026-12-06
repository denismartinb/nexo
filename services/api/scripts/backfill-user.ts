import { parseArgs } from 'node:util'
import { Firestore } from '@google-cloud/firestore'
import { firestoreDatabaseId } from '../firestore-database.ts'
import { backfillUser } from '../user-backfill.ts'

const { values } = parseArgs({ options: { 'user-id': { type: 'string' }, apply: { type: 'boolean', default: false } } })
const key = process.env.GCP_DEV19_SA_KEY
const credentials = key ? JSON.parse(key.trim().startsWith('{') ? key : Buffer.from(key, 'base64').toString()) : undefined
const db = new Firestore({ projectId: process.env.GOOGLE_CLOUD_PROJECT ?? 'mov-dev19', databaseId: firestoreDatabaseId(), ...(credentials ? { credentials } : {}) })
const totals = await backfillUser(db, values['user-id'] ?? '', values.apply)
console.log(JSON.stringify({ mode: values.apply ? 'applied' : 'dry-run', totals }))
