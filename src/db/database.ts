import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { DocumentRecord, PageRecord } from '../types/scanner';

export const DB_NAME = 'kertas-scanner-db';
export const DB_VERSION = 1;

export interface KertasDBSchema extends DBSchema {
  documents: {
    key: string;
    value: DocumentRecord;
    indexes: {
      updatedAt: number;
    };
  };
  pages: {
    key: string;
    value: PageRecord;
    indexes: {
      documentId: string;
    };
  };
}

let dbPromise: Promise<IDBPDatabase<KertasDBSchema>> | null = null;

export function getDatabase(): Promise<IDBPDatabase<KertasDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<KertasDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('documents')) {
          const docStore = db.createObjectStore('documents', { keyPath: 'id' });
          docStore.createIndex('updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('pages')) {
          const pageStore = db.createObjectStore('pages', { keyPath: 'id' });
          pageStore.createIndex('documentId', 'documentId');
        }
      },
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

export async function resetDatabaseConnection(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise;
    db.close();
    dbPromise = null;
  }
}
