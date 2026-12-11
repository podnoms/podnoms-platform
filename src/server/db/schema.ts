// Database schema. The users, accounts, sessions and verificationTokens tables
// follow the shape @auth/drizzle-adapter expects; `passwordHash` is an extra
// column for email/password sign-in.
import { relations, sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  bigint,
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgSchema,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import type { AdapterAccountType } from '@auth/core/adapters'
import type { ChatGif } from '../../lib/gifs'
import type { DirectoryLinks } from '../../lib/podcast-directories'
import type { SiteTheme } from '../../lib/theme-schema'
import { randomShortSlug } from '../../lib/slug'

// Signing in: OAuth accounts, second factors, recovery codes and password
// reset links, apart from the app's own tables. The user table stays in
// public, as nearly everything refers to it.
export const authSchema = pgSchema('auth')

export const users = pgTable(
  'user',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text('name'),
    // Their handle: their profile's address (/<slug>), which their shows'
    // addresses start with, and for @mentions in comments. Made from their name or email when they sign up (see
    // assignUserSlug in users.server.ts), after starting as a placeholder;
    // they can change it.
    slug: text('slug')
      .notNull()
      .unique()
      .$defaultFn(() => `user-${randomShortSlug()}`),
    email: text('email').unique(),
    emailVerified: timestamp('emailVerified', { mode: 'date' }),
    image: text('image'),
    // About the user, as sanitised HTML (see rich-text.server.ts).
    description: text('description'),
    // Set only for users who registered with an email and password.
    passwordHash: text('passwordHash'),
    // The authenticator app secret, encrypted (see two-factor.server.ts), once
    // the user has set one up.
    totpSecret: text('totpSecret'),
    // The time step of the last accepted authenticator code, so a code can't
    // be used twice.
    totpLastStep: integer('totpLastStep'),
    // Admins can manage the whole site (e.g. the job queues). The first user
    // to sign up becomes one (see firstUserIsAdmin in users.server.ts).
    isAdmin: boolean('isAdmin').notNull().default(false),
    // When an admin disabled the account (see setUserDisabled in admin.server.ts):
    // while set, the user can't sign in and is signed out everywhere.
    disabledAt: timestamp('disabledAt', { mode: 'date' }),
    // When an admin put the account on hold, and why (see setUserOnHold in
    // admin.server.ts): while set, signing in only shows the user the reason.
    onHoldAt: timestamp('onHoldAt', { mode: 'date' }),
    onHoldReason: text('onHoldReason'),
    // When an admin excluded the user (see setUserExcluded in admin.server.ts):
    // while set, their profile, shows, episodes, playlists and broadcasts are
    // hidden from everyone else, without them being told. Their feeds and
    // custom domains keep working, and what they do on others' shows stays.
    excludedAt: timestamp('excludedAt', { mode: 'date' }),
    // Which emails the user gets about their shows (see notifications.server.ts).
    notifyEpisodeFailed: boolean('notifyEpisodeFailed').notNull().default(true),
    notifyNewEpisodes: boolean('notifyNewEpisodes').notNull().default(true),
    // What the user hears about the shows they follow (see
    // follower-notifications.server.ts): desktop notifications, on every
    // browser they've turned them on in, and emails, which are off until
    // they choose them.
    pushLive: boolean('pushLive').notNull().default(true),
    pushNewEpisodes: boolean('pushNewEpisodes').notNull().default(true),
    // The same on the mobile app, on every device they've allowed it on (see app-push.server.ts).
    appPushLive: boolean('appPushLive').notNull().default(true),
    appPushNewEpisodes: boolean('appPushNewEpisodes').notNull().default(true),
    emailLive: boolean('emailLive').notNull().default(false),
    emailFollowedEpisodes: boolean('emailFollowedEpisodes').notNull().default(false),
    // Being @mentioned in a comment, or replied to (see comment-notifications.server.ts).
    pushMentions: boolean('pushMentions').notNull().default(true),
    emailMentions: boolean('emailMentions').notNull().default(true),
    // Whether what they play, download and share is kept against their account
    // (listening_history, see listening-history.server.ts), for admins to see.
    // Turning it off deletes what's been kept.
    keepListeningHistory: boolean('keepListeningHistory').notNull().default(true),
    // Who may start a conversation with them (see messages.server.ts):
    // 'everyone', 'following' (owners of shows they follow) or 'nobody'.
    // Admins may always.
    messagesFrom: text('messagesFrom').$type<'everyone' | 'following' | 'nobody'>().notNull().default('everyone'),
    // Shown as offline to others even while they're on the site (see presence.server.ts).
    appearOffline: boolean('appearOffline').notNull().default(false),
    // How they hear about new messages while they're away: the notifications
    // menu, desktop notifications, the app's, and an email after a while.
    inboxMessages: boolean('inboxMessages').notNull().default(true),
    pushMessages: boolean('pushMessages').notNull().default(true),
    appPushMessages: boolean('appPushMessages').notNull().default(true),
    emailMessages: boolean('emailMessages').notNull().default(true),
    // How many of a channel's newest uploads are imported when the user makes
    // a show from it, and considered on each check. Set by admins.
    channelEpisodeLimit: integer('channelEpisodeLimit').notNull().default(10),
    // Their customer in Stripe, once they've started a checkout.
    stripeCustomerId: text('stripeCustomerId').unique(),
    // Until when they keep paid features without a subscription: 14 days from
    // paid features being turned on, or from their subscription ending (see
    // subscriptions.server.ts).
    paidGraceUntil: timestamp('paidGraceUntil', { mode: 'date', withTimezone: true }),
    // Given paid features for free by an admin, for as long as this is on.
    complimentaryAccess: boolean('complimentaryAccess').notNull().default(false),
  },
  // Emails are unique regardless of case, across OAuth and password users.
  (table) => [uniqueIndex('user_email_lower_idx').on(sql`lower(${table.email})`)],
)

export const accounts = authSchema.table(
  'account',
  {
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').$type<AdapterAccountType>().notNull(),
    provider: text('provider').notNull(),
    providerAccountId: text('providerAccountId').notNull(),
    refresh_token: text('refresh_token'),
    access_token: text('access_token'),
    expires_at: integer('expires_at'),
    token_type: text('token_type'),
    scope: text('scope'),
    id_token: text('id_token'),
    session_state: text('session_state'),
  },
  (table) => [primaryKey({ columns: [table.provider, table.providerAccountId] })],
)

// Unused while sessions are JWTs (required for email/password sign-in), but
// the adapter expects it to exist.
export const sessions = authSchema.table('session', {
  sessionToken: text('sessionToken').primaryKey(),
  userId: text('userId')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expires: timestamp('expires', { mode: 'date' }).notNull(),
})

export const verificationTokens = authSchema.table(
  'verification_token',
  {
    identifier: text('identifier').notNull(),
    token: text('token').notNull(),
    expires: timestamp('expires', { mode: 'date' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.identifier, table.token] })],
)

// --- Subscriptions ------------------------------------------------------------

export const subscriptionProvider = pgEnum('subscription_provider', ['stripe', 'patreon'])

// What pays for a user's paid features (see subscriptions.server.ts): a Stripe
// subscription, or a Patreon pledge once they've connected their account.
// `externalId` is the subscription's id at Stripe, the user's id at Patreon.
// Finished ones are kept, marked inactive.
export const subscriptions = pgTable(
  'subscription',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: subscriptionProvider('provider').notNull(),
    externalId: text('externalId').notNull(),
    // The provider's own word for it, for showing to admins and debugging.
    status: text('status').notNull(),
    active: boolean('active').notNull(),
    currentPeriodEnd: timestamp('currentPeriodEnd', { mode: 'date', withTimezone: true }),
    cancelAtPeriodEnd: boolean('cancelAtPeriodEnd').notNull().default(false),
    createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updatedAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('subscription_provider_external_idx').on(table.provider, table.externalId),
    index('subscription_user_idx').on(table.userId),
  ],
)

// --- Two-factor authentication ----------------------------------------------

// A security key (such as a YubiKey) registered as a second factor via WebAuthn.
export const securityKeys = authSchema.table(
  'security_key',
  {
    // The WebAuthn credential ID, base64url-encoded.
    id: text('id').primaryKey(),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // The COSE public key, base64url-encoded.
    publicKey: text('publicKey').notNull(),
    // The key's signature counter, which only goes up unless the key was cloned.
    counter: bigint('counter', { mode: 'number' }).notNull().default(0),
    transports: text('transports').array(),
    createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('lastUsedAt', { mode: 'date', withTimezone: true }),
  },
  (table) => [index('security_key_userId_idx').on(table.userId)],
)

// Single-use codes for signing in without the second factor, stored hashed.
export const recoveryCodes = authSchema.table(
  'recovery_code',
  {
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('codeHash').notNull(),
    usedAt: timestamp('usedAt', { mode: 'date', withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.codeHash] })],
)

// --- Shows ---------------------------------------------------------------

const timestamps = {
  createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { mode: 'date', withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}

// A show (feed) owned by a user.
export const shows = pgTable(
  'show',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    // Used in the show's public URL (/<owner's slug>/<slug>), so unique per owner.
    slug: text('slug').notNull(),
    // The feed's permanent id (Podcasting 2.0's podcast:guid), made from its
    // URL when the show is created and kept when that changes (see
    // podcastGuid in feed.server.ts).
    podcastGuid: text('podcastGuid').notNull(),
    description: text('description'),
    imageUrl: text('imageUrl'),
    // One of Apple's categories and, optionally, one of its subcategories (see
    // src/lib/podcast-directories.ts).
    category: text('category'),
    subcategory: text('subcategory'),
    language: text('language').notNull().default('en'),
    explicit: boolean('explicit').notNull().default(false),
    // Private shows' pages are only shown to their owner, and their feed
    // and audio are only served with feedKey (see feed.server.ts), which the
    // owner gives to the listeners they choose. The key is made when the
    // show is first made private, and can be reset to cut listeners off.
    private: boolean('private').notNull().default(false),
    feedKey: text('feedKey'),
    // Who makes it, as shown in podcast apps; the owner's name when not set.
    author: text('author'),
    // Where directories (Spotify, say) send the code that confirms the show is
    // the owner's. Public: it's in the feed. Only set if the owner chooses to.
    ownerEmail: text('ownerEmail'),
    // The show's pages on Apple Podcasts, Spotify and the rest, once listed.
    directoryLinks: jsonb('directoryLinks').$type<DirectoryLinks>().notNull().default({}),
    // The owner's own domain for the show (see custom-domains.server.ts). It's
    // only served once its DNS records check out: a CNAME to us, and a TXT record
    // holding customDomainToken, which proves the owner controls the domain.
    customDomain: text('customDomain').unique(),
    customDomainToken: text('customDomainToken'),
    customDomainVerifiedAt: timestamp('customDomainVerifiedAt', { mode: 'date', withTimezone: true }),
    // When a verified domain's records first stopped checking out; it's dropped
    // after a few days of that, in case it was a passing DNS problem.
    customDomainFailingSince: timestamp('customDomainFailingSince', { mode: 'date', withTimezone: true }),
    // The key OBS sends to broadcast live (see live.server.ts), encrypted
    // (secrets.server.ts) so the owner can see it again; null until they make one.
    liveKey: text('liveKey'),
    // The title of the next broadcast, and of the episode made from it.
    liveTitle: text('liveTitle'),
    // The theme of the show's public pages, set on its Theme tab, over
    // the site's (see theme-schema.ts); null for the site's own.
    theme: jsonb('theme').$type<SiteTheme>(),
    ...timestamps,
  },
  (table) => [uniqueIndex('show_userId_slug_idx').on(table.userId, table.slug)],
)

// A user's old slugs, so their old addresses (and their shows' feeds, which
// podcast apps keep for ever) redirect to the new ones. Taken: no one else
// can have them.
export const userSlugAliases = pgTable('user_slug_alias', {
  slug: text('slug').primaryKey(),
  userId: text('userId')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
})

// A show's old slugs, likewise, which the owner's other shows can't take.
export const showSlugAliases = pgTable(
  'show_slug_alias',
  {
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    showId: text('showId')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.slug] }), index('show_slug_alias_showId_idx').on(table.showId)],
)

export const episodeStatus = pgEnum('episode_status', ['pending', 'processing', 'ready', 'failed'])

// An episode in a show, usually imported from a source such as a YouTube
// video or a Mixcloud/SoundCloud upload.
export const episodes = pgTable(
  'episode',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    showId: text('showId')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    // Used in the episode's URL, so unique within the show. Kept when the
    // title is edited, so links keep working.
    slug: text('slug').notNull(),
    // For the episode's share page (/s/<shortSlug>). Unique across the site,
    // and never changes.
    shortSlug: text('shortSlug')
      .notNull()
      .$defaultFn(() => randomShortSlug()),
    description: text('description'),
    imageUrl: text('imageUrl'),
    // Where the episode came from (e.g. a YouTube URL), if it was imported.
    sourceUrl: text('sourceUrl'),
    // The processed audio file, once ready.
    audioUrl: text('audioUrl'),
    audioMimeType: text('audioMimeType'),
    audioSizeBytes: bigint('audioSizeBytes', { mode: 'number' }),
    // The source's audio as it came, kept as the master everything else is
    // made from (see hls.server.ts); null for episodes made before masters
    // were kept, whose MP3 is the best copy there is.
    masterCodec: text('masterCodec'),
    masterBitrate: integer('masterBitrate'),
    masterChannels: integer('masterChannels'),
    // The current build of the episode's HLS stream, a folder under
    // MEDIA_DIR/hls/<episode id>/; null until it's built, when players use
    // the MP3.
    hlsVersion: text('hlsVersion'),
    durationSeconds: integer('durationSeconds'),
    status: episodeStatus('status').notNull().default('pending'),
    // Why processing failed, when status is 'failed'; on a ready episode, why
    // replacing its audio failed.
    error: text('error'),
    // New audio for a ready episode, while it's being made: from a link, or
    // from an uploaded file (in sources/) when sourceUrl is null. The current
    // audio stays live until the new audio is ready.
    replacement: jsonb('replacement').$type<EpisodeReplacement>(),
    explicit: boolean('explicit').notNull().default(false),
    // Private episodes are only shown to their show's owner: they're left
    // out of the feed and public pages, and their audio isn't served to anyone else.
    private: boolean('private').notNull().default(false),
    publishedAt: timestamp('publishedAt', { mode: 'date', withTimezone: true }),
    // Downloads with a higher priority go first (see download-throttle.server.ts):
    // 1 for links added by hand, 0 for a channel's uploads.
    priority: smallint('priority').notNull().default(0),
    ...timestamps,
  },
  (table) => [
    index('episode_showId_publishedAt_idx').on(table.showId, table.publishedAt),
    uniqueIndex('episode_showId_slug_idx').on(table.showId, table.slug),
    uniqueIndex('episode_shortSlug_idx').on(table.shortSlug),
  ],
)

// One shared vocabulary for shows and episodes. Names are normalised by the
// tag helpers; the index also prevents differently cased names in the database.
export const tags = pgTable(
  'tag',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
  },
  (table) => [uniqueIndex('tag_name_lower_idx').on(sql`lower(${table.name})`), uniqueIndex('tag_slug_idx').on(table.slug)],
)

export const showTags = pgTable(
  'show_tag',
  {
    showId: text('showId')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    tagId: text('tagId')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.showId, table.tagId] }), index('show_tag_tagId_idx').on(table.tagId)],
)

export const episodeTags = pgTable(
  'episode_tag',
  {
    episodeId: text('episodeId')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    tagId: text('tagId')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.episodeId, table.tagId] }), index('episode_tag_tagId_idx').on(table.tagId)],
)

// --- Channels ---------------------------------------------------------------

// A YouTube channel, Mixcloud user or the like that a show follows: its
// newest uploads become episodes, and it's checked for new ones (see
// channels.server.ts).
export const channels = pgTable(
  'channel',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    showId: text('showId')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    // Which of channelProviders (src/lib/platforms.ts) it's on.
    platform: text('platform').notNull(),
    // 'channel' (its newest uploads) or 'playlist' (every item, which only
    // admins can import, see createPlaylistShow).
    kind: text('kind').notNull().default('channel'),
    // Normalised to the list of uploads, as yt-dlp is given it.
    url: text('url').notNull(),
    title: text('title'),
    // Paused channels aren't checked.
    enabled: boolean('enabled').notNull().default(true),
    lastCheckedAt: timestamp('lastCheckedAt', { mode: 'date', withTimezone: true }),
    nextCheckAt: timestamp('nextCheckAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
    // Why the last check failed, if it did.
    lastError: text('lastError'),
    ...timestamps,
  },
  (table) => [index('channel_showId_idx').on(table.showId), index('channel_nextCheckAt_idx').on(table.nextCheckAt)],
)

// Every upload a channel has listed, whether or not it became an episode, so
// that nothing is downloaded twice, or again after its episode is deleted.
export const channelItems = pgTable(
  'channel_item',
  {
    channelId: text('channelId')
      .notNull()
      .references(() => channels.id, { onDelete: 'cascade' }),
    // "<platform>:<the platform's id for the upload>"
    sourceKey: text('sourceKey').notNull(),
    episodeId: text('episodeId').references(() => episodes.id, { onDelete: 'set null' }),
    seenAt: timestamp('seenAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.channelId, table.sourceKey] }), index('channel_item_episodeId_idx').on(table.episodeId)],
)

// Links emailed to reset a password: only a hash of each token is kept, and
// they're deleted once used (see password-reset.server.ts).
export const passwordResetTokens = authSchema.table(
  'password_reset_token',
  {
    tokenHash: text('tokenHash').primaryKey(),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expiresAt', { mode: 'date', withTimezone: true }).notNull(),
    createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('password_reset_token_userId_idx').on(table.userId)],
)

// Tokens the mobile app signs in with (see mobile-auth.server.ts), one per
// device: only a hash of each is kept. Signing out on the device deletes it.
export const mobileTokens = authSchema.table(
  'mobile_token',
  {
    tokenHash: text('tokenHash').primaryKey(),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceName: text('deviceName'),
    createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('lastUsedAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
    // Where to send this device's notifications (an Expo push token), once
    // it has allowed them. Goes with the row when the device signs out.
    pushToken: text('pushToken').unique(),
  },
  (table) => [index('mobile_token_userId_idx').on(table.userId)],
)

// --- Site settings ----------------------------------------------------------

// postgres.js and PGlite already decode JSON. Drizzle's built-in jsonb decoder
// parses strings again, turning values such as "3e357632" or "true" into other
// types. Settings can be any JSON value, so keep the driver's decoded value.
const settingJsonb = customType<{ data: unknown; driverData: unknown }>({
  dataType: () => 'jsonb',
  toDriver: (value) => JSON.stringify(value),
})

// Settings for the whole site, edited by admins: one row for each setting
// that has been saved, with its value as JSON. Settings without a row have
// their default; the names, types and defaults are in site-settings.server.ts.
// Keys starting "__" are the app's own (such as the day's visitor salt, see
// activity.server.ts), never shown as settings.
export const siteSettings = pgTable('site_settings', {
  key: text('key').primaryKey(),
  value: settingJsonb('value').notNull(),
  updatedAt: timestamps.updatedAt,
})

// Where a user left off in an episode, so playback resumes there on any device.
export const playbackPositions = pgTable(
  'playback_position',
  {
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    episodeId: text('episodeId')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    positionSeconds: integer('positionSeconds').notNull(),
    updatedAt: timestamps.updatedAt,
  },
  (table) => [primaryKey({ columns: [table.userId, table.episodeId] })],
)

// Episodes a user has played, or marked as played: the app leaves them out of
// a show's list unless asked for.
export const playedEpisodes = pgTable(
  'played_episode',
  {
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    episodeId: text('episodeId')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    createdAt: timestamps.createdAt,
  },
  (table) => [primaryKey({ columns: [table.userId, table.episodeId] })],
)

// Episodes a user likes: listed on their Likes page, and counted on the
// episode for everyone to see (see library.server.ts).
export const episodeLikes = pgTable(
  'episode_like',
  {
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    episodeId: text('episodeId')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.episodeId] }),
    index('episode_like_episodeId_idx').on(table.episodeId),
  ],
)

// Shows a user follows: their new episodes come to the user's home page,
// and the show displays how many follow it.
export const showFollows = pgTable(
  'show_follow',
  {
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    showId: text('showId')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    // Whether the user hears about this show (desktop notifications and
    // emails), or has muted it.
    notify: boolean('notify').notNull().default(true),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.showId] }),
    index('show_follow_showId_idx').on(table.showId),
  ],
)

// Shows a user has chosen not to see in their lists (Continue listening,
// New from shows you follow, Popular, Explore): see library.server.ts. The
// show's own pages, and the user's likes and playlists, still have them.
export const ignoredShows = pgTable(
  'ignored_show',
  {
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    showId: text('showId')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    createdAt: timestamps.createdAt,
  },
  (table) => [primaryKey({ columns: [table.userId, table.showId] })],
)

// The browsers a user has turned desktop notifications on in: each one's Web
// Push subscription (see push.server.ts). Dropped when the push service says
// it has gone.
export const pushSubscriptions = pgTable(
  'push_subscription',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    // The browser and system, e.g. "Firefox on Linux", for the settings page.
    label: text('label').notNull(),
    createdAt: timestamps.createdAt,
  },
  (table) => [index('push_subscription_userId_idx').on(table.userId)],
)

// A user's playlist of episodes from any shows, in their order (see
// playlists.server.ts). Private until they choose to share it; a public one
// is at /<user slug>/playlists/<slug>.
export const playlists = pgTable(
  'playlist',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    // Unique among the user's playlists; made from the title when it's created.
    slug: text('slug').notNull(),
    // Plain text.
    description: text('description'),
    private: boolean('private').notNull().default(true),
    createdAt: timestamps.createdAt,
    updatedAt: timestamps.updatedAt,
  },
  (table) => [uniqueIndex('playlist_userId_slug_idx').on(table.userId, table.slug)],
)

// The episodes in a playlist, each once, by `position` (lowest first).
export const playlistItems = pgTable(
  'playlist_item',
  {
    playlistId: text('playlistId')
      .notNull()
      .references(() => playlists.id, { onDelete: 'cascade' }),
    episodeId: text('episodeId')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    addedAt: timestamps.createdAt,
  },
  (table) => [
    primaryKey({ columns: [table.playlistId, table.episodeId] }),
    index('playlist_item_episodeId_idx').on(table.episodeId),
  ],
)

// Comments on an episode, each at a point in it, listed in that order on the
// episode's page and marked on its waveform (see comments.server.ts).
export const episodeComments = pgTable(
  'episode_comment',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    episodeId: text('episodeId')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // The comment this replies to, always a top-level one: threads are one
    // level deep. Replies go with it.
    parentId: text('parentId').references((): AnyPgColumn => episodeComments.id, { onDelete: 'cascade' }),
    // Plain text, not HTML, except that a mention is stored as <@userId> (see
    // comment_mention), so it follows the user's slug if that changes. Empty
    // when the comment is just a GIF.
    body: text('body').notNull(),
    // A GIF from KLIPY or GIPHY, shown under the text (see src/lib/gifs.ts).
    gif: jsonb('gif').$type<ChatGif>(),
    // How far into the episode it was made; a reply's is its parent's.
    atSeconds: integer('atSeconds').notNull(),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    index('episode_comment_episodeId_atSeconds_idx').on(table.episodeId, table.atSeconds),
    index('episode_comment_parentId_idx').on(table.parentId),
  ],
)

// Users who like a comment.
export const commentLikes = pgTable(
  'comment_like',
  {
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    commentId: text('commentId')
      .notNull()
      .references(() => episodeComments.id, { onDelete: 'cascade' }),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.commentId] }),
    index('comment_like_commentId_idx').on(table.commentId),
  ],
)

// The users a comment @mentions: only these <@userId> in its body are shown
// as mentions.
export const commentMentions = pgTable(
  'comment_mention',
  {
    commentId: text('commentId')
      .notNull()
      .references(() => episodeComments.id, { onDelete: 'cascade' }),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.commentId, table.userId] }), index('comment_mention_userId_idx').on(table.userId)],
)

// What each user has been told about, or could have been, whatever they've
// chosen for emails and desktop notifications: the notifications menu in the
// top bar lists these (see inbox.server.ts). Kept for 90 days.
export const notifications = pgTable(
  'notification',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // What it's about, for its icon: see NotificationKind in inbox.server.ts.
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    // Where it leads, a path on the site.
    url: text('url').notNull(),
    image: text('image'),
    readAt: timestamp('readAt', { mode: 'date', withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (table) => [index('notification_userId_createdAt_idx').on(table.userId, table.createdAt)],
)

// --- Live -------------------------------------------------------------------

// A live broadcast of a show, streamed from OBS through MediaMTX (see
// live.server.ts). Open while endedAt is null; once it ends, its recording
// becomes a private episode (see live-recordings.server.ts).
export const liveBroadcasts = pgTable(
  'live_broadcast',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    showId: text('showId')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    startedAt: timestamp('startedAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
    // When MediaMTX last listed the stream, so a dropped connection that comes
    // back soon continues the same broadcast.
    lastSeenAt: timestamp('lastSeenAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
    // When MediaMTX stopped listing the stream, while it's gone: OBS may be
    // reconnecting, or the show may be over, which its owner is asked.
    interruptedAt: timestamp('interruptedAt', { mode: 'date', withTimezone: true }),
    endedAt: timestamp('endedAt', { mode: 'date', withTimezone: true }),
    // The episode made from its recording.
    episodeId: text('episodeId').references(() => episodes.id, { onDelete: 'set null' }),
  },
  (table) => [
    index('live_broadcast_showId_startedAt_idx').on(table.showId, table.startedAt),
    // A show has at most one broadcast open.
    uniqueIndex('live_broadcast_open_idx').on(table.showId).where(sql`${table.endedAt} is null`),
  ],
)

// What viewers write in a broadcast's chat. Plain text, not HTML.
export const liveChatMessages = pgTable(
  'live_chat_message',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    broadcastId: text('broadcastId')
      .notNull()
      .references(() => liveBroadcasts.id, { onDelete: 'cascade' }),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Empty for a message that's only a GIF.
    body: text('body').notNull(),
    // A GIF sent with (or as) the message, as the provider gave it.
    gif: jsonb('gif').$type<ChatGif>(),
    createdAt: timestamps.createdAt,
  },
  (table) => [index('live_chat_message_broadcastId_createdAt_idx').on(table.broadcastId, table.createdAt)],
)

// What listeners do with episodes, for show owners' stats (see
// activity.server.ts). Nothing here identifies a person: there's no IP or
// account, only a hash that changes daily and where they roughly were.
export const activityType = pgEnum('activity_type', ['play', 'download', 'share'])
// Where it happened: the site's own pages, an episode's share page, a
// player embedded on another site, or a podcast app (or anything else)
// fetching the audio directly.
export const activitySource = pgEnum('activity_source', ['web', 'listen', 'embed', 'app'])

export const episodeActivity = pgTable(
  'episode_activity',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    episodeId: text('episodeId')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    showId: text('showId')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    type: activityType('type').notNull(),
    source: activitySource('source').notNull(),
    // For a share, what was shared: 'link' or 'embed'.
    detail: text('detail'),
    // The IP address and user agent, hashed with that day's salt (see
    // saltFor in activity.server.ts), so a visitor can be counted once a day
    // but not followed from one day to the next.
    visitorHash: text('visitorHash').notNull(),
    // From the IP address, which isn't kept. ISO 3166 codes for the country
    // and region.
    country: text('country'),
    region: text('region'),
    city: text('city'),
    // From the user agent: the app or browser, its OS and the kind of device.
    client: text('client'),
    os: text('os'),
    device: text('device'),
    userAgent: text('userAgent'),
    // The site that linked or embedded it, if any.
    referrerHost: text('referrerHost'),
    occurredAt: timestamp('occurredAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('episode_activity_showId_occurredAt_idx').on(table.showId, table.occurredAt),
    index('episode_activity_episodeId_occurredAt_idx').on(table.episodeId, table.occurredAt),
    // Each visitor counts once a day for each episode and kind of activity;
    // hashes change daily, so this is per day.
    uniqueIndex('episode_activity_once_a_day_idx').on(table.episodeId, table.type, table.visitorHash),
  ],
)

// --- Direct messages (see messages.server.ts) -----------------------------

// A conversation between two users. `pairKey` is their ids, sorted and
// joined with ':', so there's only ever one between the same two.
export const conversations = pgTable(
  'conversation',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    pairKey: text('pairKey').notNull(),
    createdAt: timestamps.createdAt,
    // When its latest message was sent, for ordering the inbox.
    lastMessageAt: timestamp('lastMessageAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('conversation_pairKey_idx').on(table.pairKey)],
)

// Each of a conversation's two users, with how far they've read.
export const conversationMembers = pgTable(
  'conversation_member',
  {
    conversationId: text('conversationId')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Messages sent after this are unread.
    lastReadAt: timestamp('lastReadAt', { mode: 'date', withTimezone: true }),
    // When they were last emailed about unread messages here, so each spell
    // of unread messages is emailed once.
    emailedAt: timestamp('emailedAt', { mode: 'date', withTimezone: true }),
    // They removed it from their inbox: it comes back with the next message,
    // showing only what came after.
    hiddenAt: timestamp('hiddenAt', { mode: 'date', withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.userId] }),
    index('conversation_member_userId_idx').on(table.userId),
  ],
)

export const directMessages = pgTable(
  'direct_message',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    conversationId: text('conversationId')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    senderId: text('senderId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Plain text; empty when it's only a GIF.
    body: text('body').notNull(),
    // A GIF from KLIPY or GIPHY, as in live chat (see src/lib/gifs.ts).
    gif: jsonb('gif').$type<ChatGif>(),
    createdAt: timestamps.createdAt,
  },
  (table) => [index('direct_message_conversationId_createdAt_idx').on(table.conversationId, table.createdAt)],
)

// Users someone has blocked: neither can message the other.
export const userBlocks = pgTable(
  'user_block',
  {
    blockerId: text('blockerId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    blockedId: text('blockedId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamps.createdAt,
  },
  (table) => [primaryKey({ columns: [table.blockerId, table.blockedId] }), index('user_block_blockedId_idx').on(table.blockedId)],
)

// What signed-in users play, download and share, against their account, for
// admins (see listening-history.server.ts). Separate from episode_activity,
// which never says who: show owners never see this. Only kept for users with
// keepListeningHistory on, once a day for each episode and kind, for a year.
export const listeningEvents = pgTable(
  'listening_history',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    episodeId: text('episodeId')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    type: activityType('type').notNull(),
    source: activitySource('source').notNull(),
    // For a share, what was shared: 'link' or 'embed'.
    detail: text('detail'),
    // The UTC day, so each counts once a day.
    day: date('day', { mode: 'string' }).notNull(),
    occurredAt: timestamp('occurredAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('listening_history_userId_occurredAt_idx').on(table.userId, table.occurredAt),
    uniqueIndex('listening_history_once_a_day_idx').on(table.userId, table.episodeId, table.type, table.day),
  ],
)

// A link to an episode's share page (/s/<shortSlug>?t=<token>) that its
// owner made for someone, so they can see whether it was opened (see
// tracked-links.server.ts). Only counts and times are kept, nothing about
// the visitor; who it was is only what the owner wrote in the label.
export const trackedLinks = pgTable(
  'tracked_link',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    episodeId: text('episodeId')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    // In the link; unique across the site.
    token: text('token')
      .notNull()
      .$defaultFn(() => randomShortSlug(10)),
    // Who it's for, as the owner put it.
    label: text('label').notNull(),
    openCount: integer('openCount').notNull().default(0),
    firstOpenedAt: timestamp('firstOpenedAt', { mode: 'date', withTimezone: true }),
    lastOpenedAt: timestamp('lastOpenedAt', { mode: 'date', withTimezone: true }),
    playCount: integer('playCount').notNull().default(0),
    lastPlayedAt: timestamp('lastPlayedAt', { mode: 'date', withTimezone: true }),
    createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('tracked_link_token_idx').on(table.token), index('tracked_link_episodeId_idx').on(table.episodeId)],
)

// An episode's tracklist, in the order its owner put it (see tracklist.server.ts).
// Optional: most episodes that aren't mixes have none. Times are seconds into
// the episode; either may be unknown, and a track without an end runs until
// the next one starts.
export const episodeTracks = pgTable(
  'episode_track',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    episodeId: text('episodeId')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    artist: text('artist'),
    title: text('title').notNull(),
    startSeconds: integer('startSeconds'),
    endSeconds: integer('endSeconds'),
    // Admins' tracks to add to Tune ID's library, as a clip of this episode
    // (see tracklist-clips.server.ts): the clip's track ID in the service, and
    // what it was sent as (times and tags), so a change sends it again; or why
    // it couldn't be added.
    tuneId: boolean('tuneId').notNull().default(false),
    tuneIdTrack: integer('tuneIdTrack'),
    tuneIdSentAs: text('tuneIdSentAs'),
    tuneIdError: text('tuneIdError'),
    createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('episode_track_episodeId_position_idx').on(table.episodeId, table.position)],
)

// Identifications of a whole mix's tracks, run by admins (see
// track-id-runs.server.ts): what was found, for an admin to look over and
// use as the episode's tracklist or not.
export type IdentifiedTrackRow = {
  artist: string | null
  title: string
  startSeconds: number
  endSeconds: number | null
  score: number
  tempo: number
  // Found by asking Shazam about a stretch Panako didn't know, so it has no
  // score or tempo, and its times are the stretch's.
  source?: 'shazam'
}

export const trackIdRuns = pgTable(
  'track_id_run',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    episodeId: text('episodeId')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    requestedBy: text('requestedBy').references(() => users.id, { onDelete: 'set null' }),
    status: text('status', { enum: ['queued', 'running', 'done', 'failed'] })
      .notNull()
      .default('queued'),
    tracks: jsonb('tracks').$type<IdentifiedTrackRow[]>(),
    error: text('error'),
    createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('startedAt', { mode: 'date', withTimezone: true }),
    finishedAt: timestamp('finishedAt', { mode: 'date', withTimezone: true }),
    // When its tracks were made the episode's tracklist.
    appliedAt: timestamp('appliedAt', { mode: 'date', withTimezone: true }),
  },
  (table) => [index('track_id_run_episodeId_createdAt_idx').on(table.episodeId, table.createdAt)],
)

// Each user's library in Tune ID's shared one (see fingerprints.server.ts):
// what they've fingerprinted on /fingerprints, kept by podnoms-fingerprint as
// a library of its own, which admins can remove.
export const fingerprintLibraries = pgTable('fingerprint_library', {
  userId: text('userId')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  // The library's ID in podnoms-fingerprint's catalog.
  serviceLibraryId: integer('serviceLibraryId').notNull().unique(),
  tracks: integer('tracks').notNull().default(0),
  // Tracks sent on `day` (UTC), for the daily limit.
  day: date('day', { mode: 'string' }).notNull().defaultNow(),
  tracksToday: integer('tracksToday').notNull().default(0),
  createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
})

// Reports of an image on the site (see reports.server.ts): a show's or
// episode's artwork, or a profile picture.
export const contentReports = pgTable(
  'content_report',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    // 'show', 'episode' or 'user' (ReportTargetKind), and its ID; not a
    // foreign key, so the report outlives what it was about.
    targetKind: text('targetKind').notNull(),
    targetId: text('targetId').notNull(),
    // The image as it was when reported.
    imageUrl: text('imageUrl').notNull(),
    // Whose image it is.
    ownerId: text('ownerId').references(() => users.id, { onDelete: 'set null' }),
    // ReportReason.
    reason: text('reason').notNull(),
    details: text('details'),
    reporterId: text('reporterId').references(() => users.id, { onDelete: 'set null' }),
    // The reporter's address and user agent hashed with the day's salt, as
    // for episode_activity, so each visitor can report each image once a day.
    reporterHash: text('reporterHash').notNull(),
    createdAt: timestamp('createdAt', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
    // ReportResolution, once an admin has dealt with it.
    resolution: text('resolution'),
    resolvedAt: timestamp('resolvedAt', { mode: 'date', withTimezone: true }),
    resolvedById: text('resolvedById').references(() => users.id, { onDelete: 'set null' }),
    // For a preserved image: who its owner was then, kept with the copy in
    // case the account is deleted before the authorities ask.
    evidence: jsonb('evidence').$type<{ ownerId: string | null; ownerName: string | null; ownerEmail: string | null; what: string }>(),
  },
  (table) => [
    index('content_report_resolvedAt_idx').on(table.resolvedAt),
    uniqueIndex('content_report_once_a_day_idx').on(table.targetKind, table.targetId, table.imageUrl, table.reporterHash),
  ],
)

export const usersRelations = relations(users, ({ many }) => ({
  shows: many(shows),
}))

export const showsRelations = relations(shows, ({ one, many }) => ({
  owner: one(users, { fields: [shows.userId], references: [users.id] }),
  episodes: many(episodes),
  channels: many(channels),
}))

export const channelsRelations = relations(channels, ({ one, many }) => ({
  show: one(shows, { fields: [channels.showId], references: [shows.id] }),
  items: many(channelItems),
}))

export const channelItemsRelations = relations(channelItems, ({ one }) => ({
  channel: one(channels, { fields: [channelItems.channelId], references: [channels.id] }),
}))

export const episodesRelations = relations(episodes, ({ one }) => ({
  show: one(shows, { fields: [episodes.showId], references: [shows.id] }),
}))

export type Show = typeof shows.$inferSelect
export type NewShow = typeof shows.$inferInsert
export type Episode = typeof episodes.$inferSelect
export type NewEpisode = typeof episodes.$inferInsert
export type Channel = typeof channels.$inferSelect
export type LiveBroadcast = typeof liveBroadcasts.$inferSelect
export type EpisodeReplacement = { sourceUrl: string | null }
export type EpisodeStatus = (typeof episodeStatus.enumValues)[number]
export type ActivityType = (typeof activityType.enumValues)[number]
export type ActivitySource = (typeof activitySource.enumValues)[number]
