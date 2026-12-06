// What this browser remembers about a user's fingerprinting, in IndexedDB, so
// a later visit carries on: the folder (its handle, where the browser can
// keep one), and each file's ID and whether it couldn't be read. What was sent
// is the server's to say (checkKnownFingerprints). Nothing here leaves the
// computer.
import type { FolderHandle, MusicFile } from '~/lib/fingerprint/folder'

export type SavedFolder = { name: string; handle: FolderHandle | null; files: number; savedAt: number }
export type SavedFile = { id?: number; failed?: string }

const version = 1

function open(userId: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(`fingerprints-${userId}`, version)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('folder')
      request.result.createObjectStore('files')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function run<T>(userId: string, store: 'folder' | 'files', mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void) {
  return open(userId).then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const transaction = db.transaction(store, mode)
        const request = work(transaction.objectStore(store))
        transaction.oncomplete = () => {
          db.close()
          resolve(request ? request.result : undefined)
        }
        transaction.onerror = () => {
          db.close()
          reject(transaction.error)
        }
      }),
  )
}

// A file as it's remembered: by where it is and its size and date, so an
// edited or replaced file counts as new.
export const fileKey = (file: Pick<MusicFile, 'path' | 'size' | 'lastModified'>) => `${file.path}|${file.size}|${file.lastModified}`

export const loadFolder = (userId: string) => run<SavedFolder>(userId, 'folder', 'readonly', (store) => store.get('current'))

export const saveFolder = (userId: string, folder: SavedFolder) =>
  run(userId, 'folder', 'readwrite', (store) => void store.put(folder, 'current'))

export async function loadFiles(userId: string) {
  const entries = new Map<string, SavedFile>()
  await open(userId).then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const transaction = db.transaction('files', 'readonly')
        const cursor = transaction.objectStore('files').openCursor()
        cursor.onsuccess = () => {
          const at = cursor.result
          if (!at) return
          entries.set(String(at.key), at.value as SavedFile)
          at.continue()
        }
        transaction.oncomplete = () => {
          db.close()
          resolve()
        }
        transaction.onerror = () => {
          db.close()
          reject(transaction.error)
        }
      }),
  )
  return entries
}

export const saveFiles = (userId: string, files: [string, SavedFile][]) =>
  files.length === 0
    ? Promise.resolve(undefined)
    : run(userId, 'files', 'readwrite', (store) => {
        for (const [key, value] of files) store.put(value, key)
      })

// Forgets the folder and its files (starting again, or a different folder).
export const forget = (userId: string) =>
  Promise.all([
    run(userId, 'folder', 'readwrite', (store) => void store.clear()),
    run(userId, 'files', 'readwrite', (store) => void store.clear()),
  ])
