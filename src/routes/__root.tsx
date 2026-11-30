/// <reference types="vite/client" />
import { useEffect, type CSSProperties, type ReactNode } from 'react'
import { HeadContent, Outlet, Scripts, createRootRoute, retainSearchParams, useMatches } from '@tanstack/react-router'
import { AccountOnHoldDialog } from '~/components/account-on-hold-dialog'
import { AppSidebar } from '~/components/app-sidebar'
import { ThemeProvider } from '~/components/theme-provider'
import { MessagesProvider } from '~/components/messages-provider'
import { TopNav } from '~/components/top-nav'
import { SidebarInset, SidebarProvider } from '~/components/ui/sidebar'
import { LoginDialog } from '~/components/login-dialog'
import { PlayerBar } from '~/components/player/player-bar'
import { PlayerProvider } from '~/components/player/player-provider'
import { PublicHeader } from '~/components/public-header'
import { TwoFactorDialog } from '~/components/two-factor-dialog'
import { ViewAsBanner, useViewAsTab } from '~/components/view-as-banner'
import { fetchOAuthProviders, fetchAuthState } from '~/functions/auth'
import { fetchBranding } from '~/functions/branding'
import { fetchErrorReportingDsn } from '~/functions/error-reporting'
import { fetchFollowedShows } from '~/functions/library'
import { fetchMyShows } from '~/functions/shows'
import { fetchSiteLinks } from '~/functions/site-links'
import { readShowSort } from '~/lib/show-sort'
import { brandIconUrl, defaultBranding, siteThemeStyleId } from '~/lib/branding'
import { fontCssUrl } from '~/lib/theme-fonts'
import { startClientErrorReporting } from '~/lib/client-errors'
import { currentDomainShow, domainShowAttribute, isCustomDomain } from '~/lib/current-domain'
import { inAppShell } from '~/lib/app-shell'
import { loginSearchSchema } from '~/lib/login-search'
import appCss from '~/styles/app.css?url'

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    // Renders the page on its own, without the app's shell, header, player or
    // dialogs, as for the embeddable player.
    bare?: boolean
    // A public page (a show or episode anyone can visit). Visitors get it
    // with the player but without the public header, as the show's own
    // page; signed-in users get it in the app's shell, so their library is a
    // click away, except on the show's own domain.
    publicPage?: boolean
    // Draws its own header, so visitors don't get the public header, as for
    // the landing page.
    ownHeader?: boolean
  }
}

// Full-document SSR: the root route renders <html> itself, so the server
// streams the entire document and the client hydrates it.
export const Route = createRootRoute({
  // Makes the signed-in user available to every route as `context.session`,
  // and, while a sign-in waits for its second factor, `context.twoFactor`.
  beforeLoad: () => fetchAuthState(),
  validateSearch: loginSearchSchema,
  // The visitor's view lasts as links are followed, e.g. in the Theme tab's frame.
  search: { middlewares: [retainSearchParams(['preview'])] },
  // OAuth providers with keys (for the login dialog), the user's shows and
  // the ones they follow (for the sidebar), where to report browser errors,
  // where to donate and chat (for the top nav), and the site's branding.
  // Loaded once; creating or following a show, or saving the branding,
  // calls router.invalidate().
  loader: async ({ context }) => {
    const [providers, shows, following, errorReportingDsn, siteLinks, branding] = await Promise.all([
      fetchOAuthProviders(),
      context.session ? fetchMyShows() : [],
      context.session ? fetchFollowedShows() : [],
      fetchErrorReportingDsn(),
      fetchSiteLinks(),
      fetchBranding(),
    ])
    return { providers, shows, following, showSort: readShowSort(), errorReportingDsn, siteLinks, branding }
  },
  staleTime: Infinity,
  // Defaults: a page's own tags of the same name or property replace these.
  head: ({ loaderData }) => {
    const branding = loaderData?.branding ?? defaultBranding
    return {
      meta: [
        { charSet: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { title: branding.name },
        { name: 'description', content: branding.description },
        { property: 'og:site_name', content: branding.name },
        { name: 'twitter:card', content: 'summary' },
        { name: 'theme-color', content: '#ffffff' },
        loaderData?.siteLinks.googleSiteVerification
          ? { name: 'google-site-verification', content: loaderData.siteLinks.googleSiteVerification }
          : undefined,
        loaderData?.siteLinks.bingSiteVerification
          ? { name: 'msvalidate.01', content: loaderData.siteLinks.bingSiteVerification }
          : undefined,
      ],
      links: [
        { rel: 'stylesheet', href: appCss },
        { rel: 'icon', type: 'image/png', sizes: '32x32', href: brandIconUrl(branding, 32) },
        { rel: 'icon', type: 'image/png', sizes: '16x16', href: brandIconUrl(branding, 16) },
        { rel: 'apple-touch-icon', sizes: '180x180', href: brandIconUrl(branding, 180) },
        { rel: 'manifest', href: '/site.webmanifest' },
        // The theme's fonts, which the site serves itself.
        ...(branding.theme?.fonts ?? []).map((font) => ({ rel: 'stylesheet', href: fontCssUrl(font) })),
      ],
      // The site's analytics, when an admin has set it up.
      scripts: branding.analytics ? [{ src: branding.analytics.src, defer: true, ...branding.analytics.attributes }] : [],
    }
  },
  component: RootComponent,
})

function RootComponent() {
  const { session } = Route.useRouteContext()
  const { errorReportingDsn, branding } = Route.useLoaderData()
  useEffect(() => startClientErrorReporting(errorReportingDsn), [errorReportingDsn])
  useViewAsTab(Boolean(session?.viewingAs))
  const bare = useMatches({ select: (matches) => matches.some((match) => match.staticData.bare) })
  const publicPage = useMatches({ select: (matches) => matches.some((match) => match.staticData.publicPage) })
  const ownHeader = useMatches({ select: (matches) => matches.some((match) => match.staticData.ownHeader) })
  const { preview } = Route.useSearch()
  return (
    <RootDocument
      signedIn={Boolean(session)}
      viewingAs={session?.viewingAs ? (session.user.name ?? session.user.email) : null}
      bare={bare}
      publicPage={publicPage}
      ownHeader={ownHeader}
      preview={preview === true}
      themeCss={branding.theme?.css ?? ''}
    >
      <Outlet />
    </RootDocument>
  )
}

function RootDocument({
  signedIn,
  viewingAs,
  bare,
  publicPage,
  ownHeader,
  preview,
  themeCss,
  children,
}: {
  signedIn: boolean
  // The name of the user an admin is viewing the site as, read-only.
  viewingAs: string | null
  bare: boolean
  publicPage: boolean
  ownHeader: boolean
  // The page as visitors see it, though signed in (see app-shell.ts).
  preview: boolean
  // The theme admins chose (see branding.server.ts), over app.css's own.
  themeCss: string
  children: ReactNode
}) {
  const domainShow = currentDomainShow()
  return (
    // ThemeProvider's inline script sets the theme class on <html> before hydration.
    <html lang="en" suppressHydrationWarning data-custom-domain={domainShow ? domainShowAttribute(domainShow) : undefined}>
      <head>
        <HeadContent />
        {/* The admin Theme tab swaps this element's contents to preview a theme. */}
        <style id={siteThemeStyleId} dangerouslySetInnerHTML={{ __html: themeCss }} />
      </head>
      {/* Browser extensions add attributes to <body> before React hydrates. */}
      <body suppressHydrationWarning>
        <ThemeProvider>
          {/* The app shell (sidebar and top nav) is only for signed-in users,
              and not on a show's own domain or in the visitor's view.
              Everyone gets the player, so public pages can play episodes. */}
          {bare ? (
            children
          ) : (
            // One player around both layouts, so what's playing carries on
            // between the app and public pages.
            <PlayerProvider signedIn={signedIn}>
              {inAppShell({ signedIn, publicPage, preview }) ? (
                <MessagesProvider>
                <SidebarProvider style={{ '--sidebar-width': '18rem' } as CSSProperties}>
                  <AppSidebar />
                  {/* --top-nav-height lets sticky content sit below the sticky top nav. */}
                  <SidebarInset className="pb-(--player-height)" style={{ '--top-nav-height': '3.5rem' } as CSSProperties}>
                    <TopNav />
                    {children}
                  </SidebarInset>
                </SidebarProvider>
                </MessagesProvider>
              ) : (
                <>
                  {!publicPage && !ownHeader && <PublicHeader />}
                  <div className="pb-(--player-height)">{children}</div>
                </>
              )}
              {/* Outside the sidebar layout, so it spans the full width below the sidebar. */}
              <PlayerBar />
            </PlayerProvider>
          )}
          {viewingAs !== null && !bare && <ViewAsBanner name={viewingAs} />}
          {/* A show's own domain has no accounts. */}
          {!bare && !isCustomDomain() && (
            <>
              <LoginDialog />
              <TwoFactorDialog />
              <AccountOnHoldDialog />
            </>
          )}
        </ThemeProvider>
        <Scripts />
      </body>
    </html>
  )
}
