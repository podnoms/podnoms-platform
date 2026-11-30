// The emails the site sends. Each is a message (subject, inbox preview and
// content); renderEmail puts it in the site's layout (emails/layout.tsx) and
// makes the HTML and plain-text versions, so every email looks the same.
import '@tanstack/react-start/server-only'
import type { ReactNode } from 'react'
import { render } from '@react-email/components'
import { platformNames, type Platform } from '~/lib/platforms'
import { reportReasonNames, type ReportReason } from '~/lib/report-schema'
import {
  colors,
  EmailButton,
  EmailDivider,
  EmailHeading,
  EmailLayout,
  EmailLink,
  EmailText,
} from '~/server/emails/layout'
import { getBranding } from '~/server/branding.server'
import { emailLogo, logoCid } from '~/server/emails/logo.server'

export type EmailMessage = {
  subject: string
  // The line inboxes show after the subject.
  preview: string
  content: ReactNode
  // Why the reader got this email, under the card.
  footer?: ReactNode
}

export async function renderEmail(message: EmailMessage, origin: string | null) {
  const branding = await getBranding()
  const email = (
    <EmailLayout siteName={branding.name} siteTagline={branding.tagline} origin={origin} preview={message.preview} footer={message.footer}>
      {message.content}
    </EmailLayout>
  )
  const [html, text, logo] = await Promise.all([
    render(email),
    // Leaves out what only makes sense in HTML (marked data-skip-in-text).
    render(email, { plainText: true }),
    emailLogo(),
  ])
  // The icon the layout shows, attached to the email itself.
  const attachments = [{ filename: 'logo.png', content: logo, cid: logoCid, contentDisposition: 'inline' as const }]
  return { html, text, attachments }
}

// `siteName` in each is the site's name (see branding.server.ts).

export function testEmail(siteName: string): EmailMessage {
  return {
    subject: `${siteName} test email`,
    preview: 'If you’re reading this, email is working.',
    content: (
      <>
        <EmailHeading>Email is working</EmailHeading>
        <EmailText>This is a test email from {siteName}. If you’re reading it, your mail server is set up.</EmailText>
        <EmailText muted>
          If it landed in spam, check that your mail server is allowed to send for the From address’s domain
          (its SPF and DKIM records).
        </EmailText>
      </>
    ),
    footer: `Sent from the ${siteName} admin page.`,
  }
}

export function passwordResetEmail(link: string, siteName: string): EmailMessage {
  return {
    subject: `Reset your ${siteName} password`,
    preview: 'Choose a new password. The link works once, for an hour.',
    content: (
      <>
        <EmailHeading>Reset your password</EmailHeading>
        <EmailText>Someone (hopefully you) asked to reset the password for your {siteName} account.</EmailText>
        <EmailButton href={link}>Choose a new password</EmailButton>
        <EmailText muted>
          Or paste this link into your browser: <EmailLink href={link}>{link}</EmailLink>
        </EmailText>
      </>
    ),
    footer: 'The link works once, for an hour. If you didn’t ask for it, ignore this email: your password stays as it is.',
  }
}

export type NotificationEvent =
  | { type: 'episodeFailed'; showTitle: string; episodeTitle: string; error: string | null; link: string | null }
  | { type: 'newEpisodes'; showTitle: string; count: number; link: string | null }
  // New episodes from a show the user follows (see follower-notifications.server.ts).
  | { type: 'followedEpisodes'; showTitle: string; titles: string[]; link: string | null }
  // Someone mentioned the user in a comment, or replied to theirs (see
  // comment-notifications.server.ts).
  | {
      type: 'comment'
      kind: 'mention' | 'reply'
      authorName: string
      episodeTitle: string
      showTitle: string
      excerpt: string
      link: string | null
    }

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function EventRow({ event }: { event: NotificationEvent }) {
  const failed = event.type === 'episodeFailed'
  return (
    <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ marginBottom: '12px' }}>
      <tbody>
        <tr>
          <td
            style={{
              borderLeft: `3px solid ${failed ? '#ef4444' : colors.accent}`,
              padding: '4px 0 4px 12px',
              fontSize: '15px',
              lineHeight: '22px',
              color: colors.text,
            }}
          >
            {event.type === 'episodeFailed' ? (
              <>
                <strong>{event.episodeTitle}</strong> in {event.showTitle} couldn’t be processed
                {event.error ? <div style={{ fontSize: '13px', color: colors.muted }}>{event.error}</div> : null}
              </>
            ) : event.type === 'comment' ? (
              <>
                <strong>{event.authorName}</strong> {event.kind === 'mention' ? 'mentioned you' : 'replied to you'} on{' '}
                <strong>{event.episodeTitle}</strong> in {event.showTitle}
                <div style={{ fontSize: '13px', color: colors.muted }}>{event.excerpt}</div>
              </>
            ) : event.type === 'newEpisodes' ? (
              <>
                <strong>{plural(event.count, 'new episode')}</strong> from {event.showTitle}’s channel
              </>
            ) : (
              <>
                {event.titles.length === 1 ? <strong>{event.titles[0]}</strong> : <strong>{plural(event.titles.length, 'new episode')}</strong>}{' '}
                from {event.showTitle}
                {event.titles.length > 1 && (
                  <div style={{ fontSize: '13px', color: colors.muted }}>{event.titles.join(' · ')}</div>
                )}
              </>
            )}
            {event.link && (
              <div style={{ fontSize: '13px' }}>
                <EmailLink href={event.link}>
                  {event.type === 'episodeFailed'
                    ? 'Retry or upload it again'
                    : event.type === 'newEpisodes'
                      ? 'See them'
                      : event.type === 'comment'
                        ? 'See the comment'
                        : 'Listen'}
                </EmailLink>
              </div>
            )}
          </td>
        </tr>
      </tbody>
    </table>
  )
}

// Everything that happened to the user's shows, and the ones they follow,
// in the last few minutes, in one email.
export function notificationDigestEmail(events: NotificationEvent[], settingsLink: string | null, siteName: string): EmailMessage {
  const failures = events.filter((event) => event.type === 'episodeFailed').length
  const added = events.reduce((sum, event) => sum + (event.type === 'newEpisodes' ? event.count : 0), 0)
  const followed = events.flatMap((event) => (event.type === 'followedEpisodes' ? [event] : []))
  const comments = events.flatMap((event) => (event.type === 'comment' ? [event] : []))
  // About the user's own shows if there's anything, as that's more
  // pressing, then about them, then the shows they follow.
  const subject =
    failures && added
      ? `${plural(failures, 'episode')} failed, ${added} new`
      : failures
        ? `${failures === 1 ? 'An episode' : `${failures} episodes`} couldn’t be processed`
        : added
          ? `${plural(added, 'new episode')} on ${siteName}`
          : comments.length === 1
            ? `${comments[0]!.authorName} ${comments[0]!.kind === 'mention' ? 'mentioned you' : 'replied to you'}`
            : comments.length > 1
              ? `${comments.length} mentions and replies on ${siteName}`
              : followed.length === 1 && followed[0]!.titles.length === 1
            ? `New from ${followed[0]!.showTitle}: ${followed[0]!.titles[0]}`
            : `${plural(followed.reduce((sum, event) => sum + event.titles.length, 0), 'new episode')} from shows you follow`
  const failed = events.filter((event) => event.type === 'episodeFailed')
  const news = events.filter((event) => event.type === 'newEpisodes')
  return {
    subject,
    preview: events.map((event) => event.showTitle).filter((title, i, all) => all.indexOf(title) === i).join(', '),
    content: (
      <>
        <EmailHeading>{subject}</EmailHeading>
        {failed.map((event, index) => (
          <EventRow key={`failed-${index}`} event={event} />
        ))}
        {failed.length > 0 && news.length > 0 && <EmailDivider />}
        {news.map((event, index) => (
          <EventRow key={`new-${index}`} event={event} />
        ))}
        {failed.length + news.length > 0 && comments.length > 0 && <EmailDivider />}
        {comments.map((event, index) => (
          <EventRow key={`comment-${index}`} event={event} />
        ))}
        {failed.length + news.length + comments.length > 0 && followed.length > 0 && <EmailDivider />}
        {followed.map((event, index) => (
          <EventRow key={`followed-${index}`} event={event} />
        ))}
      </>
    ),
    footer: <NotificationFooter settingsLink={settingsLink} />,
  }
}

// To admins, when a platform starts asking us to prove we're not a bot (see
// admin-alerts.server.ts).
export function subscriptionLapsedEmail(plan: string, graceDays: number, freeHours: number, billingLink: string | null, siteName: string): EmailMessage {
  return {
    subject: `Your ${siteName} ${plan} subscription has ended`,
    preview: `Your paid features and unlimited audio will stop in ${graceDays} days unless you subscribe again.`,
    content: (
      <>
        <EmailHeading>Your {plan} subscription has ended</EmailHeading>
        <EmailText>
          Your live broadcasts, custom domains, followed channels, private feeds and tracked links keep working for{' '}
          {graceDays} more days, then stop. You also won’t be able to add episodes past {freeHours} hours of audio.
          Nothing is deleted, your episodes keep playing, and private shows stay private: subscribing again brings it
          all back.
        </EmailText>
        {billingLink && (
          <EmailText>
            <EmailLink href={billingLink}>Manage your subscription</EmailLink>
          </EmailText>
        )}
      </>
    ),
  }
}

export function botCheckEmail(platform: Platform, error: string, adminLink: string | null, siteName: string): EmailMessage {
  const name = platformNames[platform]
  return {
    subject: `${name} is asking ${siteName} to prove it isn’t a bot`,
    preview: `Downloads from ${name} have stopped for everyone until yt-dlp has fresh cookies.`,
    content: (
      <>
        <EmailHeading>{name} wants {siteName} to sign in</EmailHeading>
        <EmailText>
          {name} is refusing downloads with a “confirm you’re not a bot” check, so downloads from it are paused for every
          user. They’ll be tried again later, but will probably keep failing until it’s fixed.
        </EmailText>
        <EmailText>
          Usually the cookies in YTDLP_COOKIES_FILE have expired (or it isn’t set). Export fresh ones from a signed-in
          throwaway account (see{' '}
          <EmailLink href="https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies">
            exporting YouTube cookies
          </EmailLink>
          ), replace the file, then clear the pause on the admin page.
        </EmailText>
        {adminLink && <EmailButton href={adminLink}>Open the admin page</EmailButton>}
        <EmailText muted>{error}</EmailText>
      </>
    ),
    footer: `You get this as a ${siteName} admin, at most every 6 hours while it keeps happening.`,
  }
}

export function blockedImageEmail(who: string | null, source: string | null, adminLink: string | null, siteName: string): EmailMessage {
  return {
    subject: `${siteName} refused a sexually explicit image`,
    preview: who ? `${who} tried to use it.` : 'It was downloaded as artwork.',
    content: (
      <>
        <EmailHeading>An explicit image was refused</EmailHeading>
        <EmailText>
          The image check rated an image as highly sexual, so it wasn’t saved.{' '}
          {who ? <>{who} tried to use it.</> : <>It was downloaded as artwork{source ? <> from {source}</> : null}.</>}
        </EmailText>
        <EmailText>
          The image itself isn’t kept. If this account keeps doing it, look at what else it has posted.
        </EmailText>
        {adminLink && <EmailButton href={adminLink}>Open moderation</EmailButton>}
      </>
    ),
    footer: `You get this as a ${siteName} admin, at most once a day for each user.`,
  }
}

export function contentReportEmail(
  report: { reason: ReportReason; what: string },
  adminLink: string | null,
  siteName: string,
): EmailMessage {
  const urgent = report.reason === 'childSafety'
  return {
    subject: urgent ? `Urgent: an image was reported as child abuse` : `An image was reported`,
    preview: `${report.what}: ${reportReasonNames[report.reason]}`,
    content: (
      <>
        <EmailHeading>{urgent ? 'Child safety report' : 'An image was reported'}</EmailHeading>
        <EmailText>
          Someone reported the image on {report.what}: “{reportReasonNames[report.reason]}”.
        </EmailText>
        {urgent && (
          <EmailText>
            Please look at it now. If it is child abuse imagery, choose “Preserve and take down”, which hides it at once
            but keeps a copy, then report it (to hotline.ie in Ireland, the IWF in the UK, or NCMEC in the US).
            Don’t delete or download it.
          </EmailText>
        )}
        {adminLink && <EmailButton href={adminLink}>Open moderation</EmailButton>}
      </>
    ),
    footer: `You get this as a ${siteName} admin.`,
  }
}

// Why the reader got a notification email, and where to change it.
function NotificationFooter({ settingsLink }: { settingsLink: string | null }) {
  return settingsLink ? (
    <>
      You get these emails about your shows and the ones you follow.{' '}
      <EmailLink href={settingsLink}>Choose which ones</EmailLink>.
    </>
  ) : (
    'You get these emails about your shows and the ones you follow. Choose which ones in your settings.'
  )
}

// To a follower, when a show they follow goes live: sent at once, rather
// than with the next digest.
export function liveEmail(
  showTitle: string,
  broadcastTitle: string,
  link: string | null,
  settingsLink: string | null,
): EmailMessage {
  return {
    subject: `${showTitle} is live now`,
    preview: broadcastTitle,
    content: (
      <>
        <EmailHeading>{showTitle} is live</EmailHeading>
        <EmailText>{broadcastTitle}</EmailText>
        {link && <EmailButton href={link}>Watch and chat</EmailButton>}
      </>
    ),
    footer: <NotificationFooter settingsLink={settingsLink} />,
  }
}

// Unread direct messages the user hasn't seen for a while (see
// message-notifications.server.ts): who from, with the latest of each.
export function unreadMessagesEmail(
  conversations: { senderName: string; excerpt: string; count: number }[],
  inboxLink: string | null,
  settingsLink: string | null,
  siteName: string,
): EmailMessage {
  const first = conversations[0]!
  const subject =
    conversations.length === 1
      ? `${first.senderName} sent you ${first.count === 1 ? 'a message' : plural(first.count, 'message')}`
      : `New messages from ${plural(conversations.length, 'person')} on ${siteName}`.replace('persons', 'people')
  return {
    subject,
    preview: conversations.map((conversation) => conversation.senderName).join(', '),
    content: (
      <>
        <EmailHeading>{subject}</EmailHeading>
        {conversations.map((conversation, index) => (
          <EmailText key={index}>
            <strong>{conversation.senderName}</strong>
            {conversation.count > 1 ? ` (${conversation.count})` : ''}: {conversation.excerpt}
          </EmailText>
        ))}
        {inboxLink && <EmailButton href={inboxLink}>Read and reply</EmailButton>}
      </>
    ),
    footer: <NotificationFooter settingsLink={settingsLink} />,
  }
}
