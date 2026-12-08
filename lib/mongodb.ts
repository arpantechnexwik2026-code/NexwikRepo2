import { MongoClient, type Db } from 'mongodb'

declare global {
  var _mongoClientPromise: Promise<MongoClient> | undefined
}

let productionClientPromise: Promise<MongoClient> | undefined

function connect(uri: string): Promise<MongoClient> {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 })
  return client.connect().catch(async (error) => {
    await client.close()
    throw error
  })
}

function getClientPromise(uri: string): Promise<MongoClient> {
  if (process.env.NODE_ENV === 'development') {
    globalThis._mongoClientPromise ??= connect(uri).catch((error) => {
      globalThis._mongoClientPromise = undefined
      throw error
    })
    return globalThis._mongoClientPromise
  }

  productionClientPromise ??= connect(uri).catch((error) => {
    productionClientPromise = undefined
    throw error
  })
  return productionClientPromise
}

export async function getMongoDb(): Promise<Db> {
  const uri = process.env.MONGODB_URI?.trim()
  const databaseName = process.env.MONGODB_DB?.trim()

  if (!uri || !databaseName) {
    throw new Error('MONGODB_URI and MONGODB_DB must both be configured.')
  }

  return (await getClientPromise(uri)).db(databaseName)
}
