import '@tanstack/react-start/server-only'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { env } from '~/env'

const audioDir = resolve(env.MEDIA_DIR, 'audio')
// Files users have uploaded but not yet turned into an episode, one folder per user.
const uploadsDir = resolve(env.MEDIA_DIR, 'uploads')
// Each episode's source audio as it came (its first audio track, copied into
// Matroska), which its MP3 and HLS stream are made from (see hls.server.ts).
const mastersDir = resolve(env.MEDIA_DIR, 'masters')
// Episodes' HLS streams, one folder per episode holding a folder per build
// (its version, see hls.server.ts).
const hlsDir = resolve(env.MEDIA_DIR, 'hls')
// Uploaded files waiting to be converted, kept until the episode is ready so a
// failed conversion can be retried.
const sourcesDir = resolve(env.MEDIA_DIR, 'sources')
// Show and episode artwork, as JPEGs.
const imagesDir = resolve(env.MEDIA_DIR, 'images')
// Images users have uploaded but not yet saved to a show or episode.
const stagedImagesDir = resolve(env.MEDIA_DIR, 'staged-images')
// Episode waveforms, as JSON (see waveforms.server.ts).
const waveformsDir = resolve(env.MEDIA_DIR, 'waveforms')
// Live broadcasts as MediaMTX records them, one folder per show under
// "live/" (its path names), until they're made into episodes (see
// live-recordings.server.ts). MediaMTX must write to the same place.
const liveRecordingsDir = resolve(env.MEDIA_DIR, 'live-recordings')
// The site's uploaded logo and the icons made from it (see branding.server.ts).
const brandingDir = resolve(env.MEDIA_DIR, 'branding')
// The theme's Google Fonts, one folder per font (see fonts.server.ts).
const fontsDir = resolve(env.MEDIA_DIR, 'fonts')
// MaxMind's GeoLite2 database, downloaded by geoip.server.ts.
const geoipDir = resolve(env.MEDIA_DIR, 'geoip')
// Images taken down from reports but kept as evidence (see reports.server.ts).
// Never served, and never cleaned up: only deleted by hand, once the
// authorities no longer need them.
const quarantineDir = resolve(env.MEDIA_DIR, 'quarantine')
// Deleted shows' files, one folder per show, kept for 30 days before they're
// removed for good (see deleted-shows.server.ts). Never served.
const deletedDir = resolve(env.MEDIA_DIR, 'deleted')
// Prints files admins have uploaded (see track-id.server.ts), until the track
// identifier has read them; it reads them from here (its MEDIA_DIR).
const trackIdDir = resolve(env.MEDIA_DIR, 'track-id')

// Every folder above, for the media clean-up job (see media-cleanup.server.ts).
export const mediaDirs = {
  audio: audioDir,
  masters: mastersDir,
  hls: hlsDir,
  uploads: uploadsDir,
  sources: sourcesDir,
  images: imagesDir,
  imageVariants: join(imagesDir, 'variants'),
  stagedImages: stagedImagesDir,
  waveforms: waveformsDir,
  liveRecordings: liveRecordingsDir,
  trackId: trackIdDir,
}

export async function ensureBrandingDir() {
  await mkdir(brandingDir, { recursive: true })
  return brandingDir
}

// The logo as uploaded (made square), one file per version.
export function brandLogoPath(version: string) {
  return join(brandingDir, `logo-${safeId(version)}.png`)
}

// The logo (`version`, or the default's) resized to `size` (or as the link
// preview card, "og"), made on request.
export function brandIconPath(version: string, size: number | 'og') {
  return join(brandingDir, `icon-${safeId(version)}-${size}.png`)
}

export async function ensureFontDir(slug: string) {
  const dir = join(fontsDir, safeId(slug))
  await mkdir(dir, { recursive: true })
  return dir
}

// A font's file: its stylesheet (font.css) or one of the font files it names.
export function fontFilePath(slug: string, file: string) {
  if (!/^[\w-]+\.(css|woff2)$/.test(file)) throw new Error(`Invalid font file: ${file}`)
  return join(fontsDir, safeId(slug), file)
}

export const geoipDatabasePath = join(geoipDir, 'GeoLite2-City.mmdb')

export async function ensureGeoipDir() {
  await mkdir(geoipDir, { recursive: true })
  return geoipDir
}

export async function ensureAudioDir() {
  await mkdir(audioDir, { recursive: true })
  return audioDir
}

export function episodeAudioPath(episodeId: string) {
  return join(audioDir, `${safeId(episodeId)}.mp3`)
}

// New audio for the episode, made alongside its current audio, which it
// replaces once it's ready. Without the extension, as yt-dlp adds that.
export function replacementAudioName(episodeId: string) {
  return `${safeId(episodeId)}.replacement`
}

// An episode's ID or its replacementAudioName: what its audio's files are
// named, before their extensions.
export function safeAudioName(name: string) {
  if (!/^[\w-]+(\.replacement)?$/.test(name)) throw new Error(`Invalid ID: ${name}`)
  return name
}

// Where yt-dlp saves a download, with its `%(ext)s` for it to fill in, until
// it's converted (see downloadSource).
export function downloadTemplate(name: string) {
  return join(audioDir, `${safeAudioName(name)}.download.%(ext)s`)
}

// Whether the path is one a download to downloadTemplate(name) could have:
// yt-dlp (or the fetcher) says where it saved the file, and that's then read
// and deleted, so it's only believed when it's where it was told to save it.
export function isDownloadOf(name: string, path: string) {
  const prefix = `${safeAudioName(name)}.download.`
  const file = basename(path)
  return resolve(path) === join(audioDir, file) && file.startsWith(prefix) && /^\w{1,16}$/.test(file.slice(prefix.length))
}

// `name` as for episodeMasterPath.
export function audioPath(name: string) {
  return join(audioDir, `${safeAudioName(name)}.mp3`)
}

export function replacementAudioPath(episodeId: string) {
  return join(audioDir, `${replacementAudioName(episodeId)}.mp3`)
}

export async function ensureMastersDir() {
  await mkdir(mastersDir, { recursive: true })
  return mastersDir
}

// `name` is the episode's ID, or replacementAudioName for audio replacing it.
export function episodeMasterPath(name: string) {
  return join(mastersDir, `${safeAudioName(name)}.mka`)
}

export function episodeHlsDir(episodeId: string) {
  return join(hlsDir, safeId(episodeId))
}

export function episodeHlsVersionDir(episodeId: string, version: string) {
  return join(episodeHlsDir(episodeId), safeId(version))
}

export function episodeWaveformPath(episodeId: string) {
  return join(waveformsDir, `${safeId(episodeId)}.json`)
}

// Replaced audio gets a version in its URL, so podcast apps and browsers that
// already have the old audio fetch the new.
export function episodeAudioUrl(episodeId: string, version?: string) {
  const url = `/api/episodes/${episodeId}/audio`
  return version ? `${url}?v=${version}` : url
}

export async function ensureUserUploadsDir(userId: string) {
  const dir = userUploadsDir(userId)
  await mkdir(dir, { recursive: true })
  return dir
}

// IDs become file names, so only ever accept plain ones.
function safeId(id: string) {
  if (!/^[\w-]+$/.test(id)) throw new Error(`Invalid ID: ${id}`)
  return id
}

// Deletes files in the folder that haven't changed for a day: uploads that
// were never used.
export async function removeStaleFiles(dir: string) {
  const now = Date.now()
  for (const name of await readdir(dir)) {
    const path = join(dir, name)
    const modified = await stat(path).then((s) => s.mtimeMs, () => now)
    if (now - modified > 24 * 60 * 60 * 1000) await rm(path, { force: true })
  }
}

export async function ensureTrackIdDir() {
  await mkdir(trackIdDir, { recursive: true })
  return trackIdDir
}

// An uploaded prints file, by its upload's ID, and the same path as the track
// identifier is given it: inside MEDIA_DIR.
export function stagedPrintsPath(uploadId: string) {
  return join(trackIdDir, `${safeId(uploadId)}.tar.gz`)
}
export function stagedPrintsMediaPath(uploadId: string) {
  return `track-id/${safeId(uploadId)}.tar.gz`
}

export function userUploadsDir(userId: string) {
  return join(uploadsDir, safeId(userId))
}

export function stagedUploadPath(userId: string, uploadId: string) {
  return join(userUploadsDir(userId), safeId(uploadId))
}

export async function ensureSourcesDir() {
  await mkdir(sourcesDir, { recursive: true })
  return sourcesDir
}

export function episodeSourcePath(episodeId: string) {
  return join(sourcesDir, safeId(episodeId))
}

// Where MediaMTX records the show's broadcasts (its path is "live/<show id>").
export function showLiveRecordingsDir(showId: string) {
  return join(liveRecordingsDir, 'live', safeId(showId))
}

export async function ensureImagesDir() {
  await mkdir(imagesDir, { recursive: true })
  return imagesDir
}

export function imagePath(imageId: string) {
  return join(imagesDir, `${safeId(imageId)}.jpg`)
}

// Resized copies of images, made on request. They can be deleted at any time.
export async function ensureImageVariantsDir() {
  const dir = join(imagesDir, 'variants')
  await mkdir(dir, { recursive: true })
  return dir
}

export function imageVariantPath(imageId: string, width: number, extension: 'jpg' | 'webp') {
  return join(imagesDir, 'variants', `${safeId(imageId)}-${width}.${extension}`)
}

// The image laid out for link previews (see openGraphImage).
export function openGraphImagePath(imageId: string) {
  return join(imagesDir, 'variants', `${safeId(imageId)}-og.jpg`)
}

export function imageUrl(imageId: string) {
  return `/images/${imageId}.jpg`
}

export async function ensureUserStagedImagesDir(userId: string) {
  const dir = join(stagedImagesDir, safeId(userId))
  await mkdir(dir, { recursive: true })
  return dir
}

export async function ensureQuarantineDir() {
  await mkdir(quarantineDir, { recursive: true, mode: 0o700 })
  return quarantineDir
}

export function quarantinePath(reportId: string) {
  return join(quarantineDir, `${safeId(reportId)}.jpg`)
}

export function deletedShowsDir() {
  return deletedDir
}

export function deletedShowDir(showId: string) {
  return join(deletedDir, safeId(showId))
}

export function stagedImagePath(userId: string, imageId: string) {
  return join(stagedImagesDir, safeId(userId), `${safeId(imageId)}.jpg`)
}
