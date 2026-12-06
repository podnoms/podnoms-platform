// The music folder a user fingerprints on /fingerprints. Where the browser
// has showDirectoryPicker (Chrome, Edge), the folder is read lazily and can be
// remembered (its handle kept in IndexedDB, see state.ts), so a later visit
// carries on after one click to allow it again. Elsewhere (Firefox, Safari) it
// comes from <input webkitdirectory>, and is chosen again to carry on.
import { fingerprintAudioExtensions } from '~/lib/fingerprints'

export type MusicFile = {
  // Its path inside the folder, which stays on this computer: it keys what's
  // remembered about the file here and is never sent.
  path: string
  size: number
  lastModified: number
  file: () => Promise<File>
}

// The parts of the File System Access API used here, which TypeScript's DOM
// types leave out.
type PermissionMode = { mode: 'read' }
export type FolderHandle = FileSystemDirectoryHandle & {
  values(): AsyncIterable<FileSystemDirectoryHandle | FileSystemFileHandle>
  queryPermission(options: PermissionMode): Promise<PermissionState>
  requestPermission(options: PermissionMode): Promise<PermissionState>
}
type PickerWindow = Window & { showDirectoryPicker?: (options?: { mode?: 'read'; id?: string }) => Promise<FolderHandle> }

const audio = new Set(fingerprintAudioExtensions)
export const isMusic = (name: string) =>
  !name.startsWith('.') && audio.has(name.slice(name.lastIndexOf('.') + 1).toLowerCase())

export const canRememberFolders = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window

// Asks for a folder with the browser's folder picker; null if they cancel.
export async function pickFolder(): Promise<FolderHandle | null> {
  try {
    return await (window as PickerWindow).showDirectoryPicker!({ mode: 'read', id: 'fingerprints' })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null
    throw error
  }
}

// Whether the page may still read a remembered folder, asking if `ask` (which
// needs a click).
export async function canRead(handle: FolderHandle, ask: boolean) {
  if ((await handle.queryPermission({ mode: 'read' })) === 'granted') return true
  return ask && (await handle.requestPermission({ mode: 'read' })) === 'granted'
}

// Every music file in the folder and those inside it, skipping hidden ones.
export async function filesIn(handle: FolderHandle, onFound?: (count: number) => void) {
  const found: MusicFile[] = []
  const walk = async (folder: FolderHandle, prefix: string) => {
    for await (const entry of folder.values()) {
      if (entry.name.startsWith('.')) continue
      if (entry.kind === 'directory') {
        await walk(entry as FolderHandle, `${prefix}${entry.name}/`)
      } else if (isMusic(entry.name)) {
        const file = await (entry as FileSystemFileHandle).getFile()
        const path = `${prefix}${entry.name}`
        found.push({ path, size: file.size, lastModified: file.lastModified, file: () => (entry as FileSystemFileHandle).getFile() })
        if (found.length % 200 === 0) onFound?.(found.length)
      }
    }
  }
  await walk(handle, '')
  return found
}

// The music files from an <input webkitdirectory>.
export function filesFromInput(list: FileList): MusicFile[] {
  return Array.from(list)
    .filter((file) => isMusic(file.name) && !(file.webkitRelativePath || file.name).split('/').some((part) => part.startsWith('.')))
    .map((file) => ({
      path: file.webkitRelativePath || file.name,
      size: file.size,
      lastModified: file.lastModified,
      file: async () => file,
    }))
}

// The folder's name, from a file's path (inputs don't give the folder itself).
export const folderNameOf = (files: MusicFile[]) => files[0]?.path.split('/')[0] ?? ''
