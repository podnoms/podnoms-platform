import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { episodes, liveBroadcasts } from '~/server/db/schema'
import { writeDeletedShowManifest } from '~/server/deleted-shows.server'
import { cleanUpMedia, failedSourceRemovedError } from '~/server/media-cleanup.server'
import {
  episodeAudioPath,
  episodeHlsDir,
  episodeHlsVersionDir,
  episodeMasterPath,
  episodeSourcePath,
  episodeWaveformPath,
  imagePath,
  imageVariantPath,
  mediaDirs,
  showLiveRecordingsDir,
  replacementAudioPath,
  stagedImagePath,
  stagedPrintsPath,
  stagedUploadPath,
} from '~/server/storage.server'
import { resetDb } from '../db'
import { createEpisode, createShow, createUser, db, exists } from '../helpers'

const day = 24 * 60 * 60 * 1000
// Files written now count as this old.
const later = (ms: number) => Date.now() + ms

async function touch(path: string) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, 'x')
}

const imageId = () => crypto.randomUUID()

beforeEach(() => resetDb(db))

describe('cleanUpMedia', () => {
  it("removes episode files whose episode is gone, keeping the others'", async () => {
    const show = await createShow((await createUser()).id)
    // Having its audio replaced, so its replacement and upload are in use.
    const kept = await createEpisode(show.id, { replacement: { sourceUrl: null } })
    const keptFiles = [episodeAudioPath(kept.id), replacementAudioPath(kept.id), episodeWaveformPath(kept.id), episodeSourcePath(kept.id)]
    const gone = crypto.randomUUID()
    const goneFiles = [episodeAudioPath(gone), replacementAudioPath(gone), episodeWaveformPath(gone), episodeSourcePath(gone)]
    for (const path of [...keptFiles, ...goneFiles]) await touch(path)

    const removed = await cleanUpMedia(later(2 * day))

    for (const path of keptFiles) expect(await exists(path)).toBe(true)
    for (const path of goneFiles) expect(await exists(path)).toBe(false)
    expect(removed).toMatchObject({ audio: 2, waveforms: 1, sources: 1 })
  })

  it('removes what processing left behind: unfinished downloads, replacements and the uploads of ready episodes', async () => {
    const show = await createShow((await createUser()).id)
    const ready = await createEpisode(show.id, { status: 'ready' })
    const downloading = await createEpisode(show.id, { status: 'processing', sourceUrl: 'https://video.test/x' })
    const waiting = await createEpisode(show.id, { status: 'pending', sourceUrl: null })
    const part = (id: string) => join(mediaDirs.audio, `${id}.download.webm.part`)
    const leftovers = [
      part(ready.id),
      replacementAudioPath(ready.id),
      episodeMasterPath(`${ready.id}.replacement`),
      episodeSourcePath(ready.id),
    ]
    const inUse = [episodeAudioPath(ready.id), episodeMasterPath(ready.id), part(downloading.id), episodeSourcePath(waiting.id)]
    for (const path of [...leftovers, ...inUse]) await touch(path)

    expect(await cleanUpMedia(later(day / 2))).toMatchObject({ audio: 0, masters: 0, sources: 0 })
    const removed = await cleanUpMedia(later(2 * day))

    for (const path of leftovers) expect(await exists(path)).toBe(false)
    for (const path of inUse) expect(await exists(path)).toBe(true)
    expect(removed.masters).toBe(1)
  })

  it("removes half-made image files, even of images in use", async () => {
    const image = imageId()
    await createShow((await createUser()).id, { imageUrl: `/images/${image}.jpg` })
    const leftovers = [
      `${imagePath(image)}.original`,
      `${imagePath(image)}.original.png`,
      `${imageVariantPath(image, 128, 'webp')}.${crypto.randomUUID()}.partial`,
    ]
    const inUse = [imagePath(image), imageVariantPath(image, 128, 'webp'), join(mediaDirs.imageVariants, `${image}-og.jpg`)]
    for (const path of [...leftovers, ...inUse]) await touch(path)

    const removed = await cleanUpMedia(later(2 * day))

    for (const path of leftovers) expect(await exists(path)).toBe(false)
    for (const path of inUse) expect(await exists(path)).toBe(true)
    expect(removed).toMatchObject({ images: 2, imageVariants: 1 })
  })

  it("leaves a deleted show's files for the show-archive job to move", async () => {
    await createEpisode((await createShow((await createUser()).id)).id)
    const [showId, episodeId, image] = [crypto.randomUUID(), crypto.randomUUID(), imageId()]
    await writeDeletedShowManifest({
      id: showId,
      title: 'Gone',
      slug: 'gone',
      userId: 'u1',
      imageUrl: `/images/${image}.jpg`,
      deletedAt: new Date().toISOString(),
      episodes: [{ id: episodeId, title: 'One', slug: 'one', imageUrl: null }],
    })
    const files = [episodeAudioPath(episodeId), episodeSourcePath(episodeId), imagePath(image), join(showLiveRecordingsDir(showId), 'a.mp4')]
    for (const path of files) await touch(path)

    await cleanUpMedia(later(30 * day))

    for (const path of files) expect(await exists(path)).toBe(true)
  })

  it('leaves orphaned files younger than a day', async () => {
    await createEpisode((await createShow((await createUser()).id)).id)
    const path = episodeAudioPath(crypto.randomUUID())
    await touch(path)
    await cleanUpMedia(later(day / 2))
    expect(await exists(path)).toBe(true)
  })

  it('leaves episode files alone when the database has no episodes at all', async () => {
    const path = episodeAudioPath(crypto.randomUUID())
    await touch(path)
    expect(await cleanUpMedia(later(2 * day))).toMatchObject({ audio: 0 })
    expect(await exists(path)).toBe(true)
  })

  it('removes images, and their resized copies, that nothing refers to', async () => {
    const [showImage, episodeImage, userImage, unused] = [imageId(), imageId(), imageId(), imageId()]
    const user = await createUser({ image: `/images/${userImage}.jpg` })
    const show = await createShow(user.id, { imageUrl: `/images/${showImage}.jpg` })
    await createEpisode(show.id, { imageUrl: `/images/${episodeImage}.jpg` })
    for (const id of [showImage, episodeImage, userImage, unused]) {
      await touch(imagePath(id))
      await touch(imageVariantPath(id, 128, 'webp'))
    }
    await touch(`${imagePath(unused)}.original`)

    const removed = await cleanUpMedia(later(2 * day))

    for (const id of [showImage, episodeImage, userImage]) {
      expect(await exists(imagePath(id))).toBe(true)
      expect(await exists(imageVariantPath(id, 128, 'webp'))).toBe(true)
    }
    expect(await exists(imagePath(unused))).toBe(false)
    expect(await exists(imageVariantPath(unused, 128, 'webp'))).toBe(false)
    expect(removed).toMatchObject({ images: 2, imageVariants: 1 })
  })

  it("removes staged uploads, images and prints files after a day, and users' emptied folders", async () => {
    const user = await createUser()
    const upload = stagedUploadPath(user.id, crypto.randomUUID())
    const image = stagedImagePath(user.id, imageId())
    const prints = stagedPrintsPath(crypto.randomUUID())
    await touch(upload)
    await touch(image)
    await touch(prints)

    expect(await cleanUpMedia(later(day / 2))).toMatchObject({ stagedUploads: 0, stagedImages: 0, stagedPrints: 0 })
    expect(await exists(upload)).toBe(true)

    expect(await cleanUpMedia(later(2 * day))).toMatchObject({ stagedUploads: 1, stagedImages: 1, stagedPrints: 1 })
    expect(await exists(upload)).toBe(false)
    expect(await exists(image)).toBe(false)
    expect(await exists(prints)).toBe(false)
    expect(await exists(dirname(upload))).toBe(false)
    expect(await exists(join(mediaDirs.uploads))).toBe(true)
  })

  it('removes the kept upload of an episode failed for a week, saying to upload it again', async () => {
    const show = await createShow((await createUser()).id)
    const failed = await createEpisode(show.id, { status: 'failed', error: 'ffmpeg failed', sourceUrl: null })
    await touch(episodeSourcePath(failed.id))

    expect(await cleanUpMedia(later(6 * day))).toMatchObject({ failedSources: 0 })
    expect(await exists(episodeSourcePath(failed.id))).toBe(true)

    expect(await cleanUpMedia(later(8 * day))).toMatchObject({ failedSources: 1 })
    expect(await exists(episodeSourcePath(failed.id))).toBe(false)
    const [row] = await db.select().from(episodes).where(eq(episodes.id, failed.id))
    expect(row).toMatchObject({ status: 'failed', error: failedSourceRemovedError })
  })

  it('keeps the files of failed episodes from links, and of other episodes, however old', async () => {
    const show = await createShow((await createUser()).id)
    const fromLink = await createEpisode(show.id, { status: 'failed', sourceUrl: 'https://video.test/x' })
    const pending = await createEpisode(show.id, { status: 'pending', sourceUrl: null })
    for (const { id } of [fromLink, pending]) await touch(episodeSourcePath(id))

    expect(await cleanUpMedia(later(30 * day))).toMatchObject({ failedSources: 0, sources: 0 })
    for (const { id } of [fromLink, pending]) expect(await exists(episodeSourcePath(id))).toBe(true)
  })

  it("removes masters whose episode is gone, keeping the others'", async () => {
    const show = await createShow((await createUser()).id)
    const kept = await createEpisode(show.id)
    const gone = crypto.randomUUID()
    for (const id of [kept.id, gone]) await touch(episodeMasterPath(id))
    expect((await cleanUpMedia(later(2 * day))).masters).toBe(1)
    expect(await exists(episodeMasterPath(kept.id))).toBe(true)
    expect(await exists(episodeMasterPath(gone))).toBe(false)
  })

  it("removes a stream's old versions a day after they were replaced, and gone episodes' streams", async () => {
    const show = await createShow((await createUser()).id)
    const episode = await createEpisode(show.id, { hlsVersion: 'current' })
    const gone = crypto.randomUUID()
    for (const [id, version] of [[episode.id, 'current'], [episode.id, 'old'], [episode.id, 'replaced'], [gone, 'v1']] as const) {
      await touch(join(episodeHlsVersionDir(id, version), '96k', 'seg-00000.m4s'))
    }
    // Replaced a moment ago: dated later, so younger than a day by then.
    const replaced = new Date(later(1.5 * day))
    await utimes(episodeHlsVersionDir(episode.id, 'replaced'), replaced, replaced)

    expect((await cleanUpMedia(later(2 * day))).hlsVersions).toBe(2)
    expect(await exists(episodeHlsVersionDir(episode.id, 'current'))).toBe(true)
    expect(await exists(episodeHlsVersionDir(episode.id, 'replaced'))).toBe(true)
    expect(await exists(episodeHlsVersionDir(episode.id, 'old'))).toBe(false)
    expect(await exists(episodeHlsDir(gone))).toBe(false)
  })

  it('reports nothing removed when there is nothing to remove', async () => {
    expect(await cleanUpMedia()).toEqual({
      failedSources: 0,
      audio: 0,
      masters: 0,
      hlsVersions: 0,
      waveforms: 0,
      sources: 0,
      images: 0,
      imageVariants: 0,
      stagedUploads: 0,
      stagedImages: 0,
      stagedPrints: 0,
      liveRecordings: 0,
    })
  })

  it("removes live recordings after a week, unless their show is live", async () => {
    const user = await createUser()
    const quiet = await createShow(user.id)
    const onAir = await createShow(user.id)
    await db.insert(liveBroadcasts).values({ showId: onAir.id, title: 'On air' })
    const quietFile = join(showLiveRecordingsDir(quiet.id), '2026-10-01_20-00-00-000000.mp4')
    const onAirFile = join(showLiveRecordingsDir(onAir.id), '2026-10-01_20-00-00-000000.mp4')
    for (const path of [quietFile, onAirFile]) await touch(path)

    expect(await cleanUpMedia(later(6 * day))).toMatchObject({ liveRecordings: 0 })
    expect(await cleanUpMedia(later(8 * day))).toMatchObject({ liveRecordings: 1 })
    expect(await exists(quietFile)).toBe(false)
    expect(await exists(dirname(quietFile))).toBe(false)
    expect(await exists(onAirFile)).toBe(true)
  })
})
