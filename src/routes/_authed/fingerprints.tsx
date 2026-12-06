import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { FingerprintPanel } from '~/components/fingerprint/fingerprint-panel'
import { Icons } from '~/components/icons'
import { PageHeading } from '~/components/page-section'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '~/components/ui/empty'
import { fetchFingerprintsPage } from '~/functions/fingerprints'
import { pageTitle } from '~/lib/branding'
import { pluralise } from '~/lib/format'
import { viewAsToken } from '~/lib/view-as'

// Where signed-in users add their music to Tune ID's library, fingerprinting
// it in this browser (see fingerprints.server.ts).
export const Route = createFileRoute('/_authed/fingerprints')({
  loader: () => fetchFingerprintsPage(),
  head: ({ matches }) => ({ meta: [{ title: pageTitle(matches, 'Fingerprints') }] }),
  component: FingerprintsPage,
})

function FingerprintsPage() {
  const { userId, enabled, version, tracks } = Route.useLoaderData()
  // Batches are sent as the tab's own user, so a View as tab can't send any.
  const [viewingAs, setViewingAs] = useState(false)
  useEffect(() => setViewingAs(!!viewAsToken()), [])

  return (
    <div className="mx-auto flex w-full max-w-page flex-col gap-8 p-4 md:p-8">
      <PageHeading
        icon={<Icons.fingerprints />}
        title="Fingerprints"
        description={tracks > 0 ? `${pluralise(tracks, 'track')} added to Tune ID` : 'Add your music to what Tune ID knows.'}
      />
      <div className="w-full max-w-2xl">
        {!enabled ? (
          <Unavailable title="Not set up" description="Track identification isn’t set up on this site." />
        ) : !version ? (
          <Unavailable title="Not available right now" description="The fingerprinter can’t be reached. Try again later." />
        ) : viewingAs ? (
          <Unavailable title="Not while viewing as someone" description="Music can only be added from their own account." />
        ) : (
          <FingerprintPanel userId={userId} version={version} />
        )}
      </div>
    </div>
  )
}

function Unavailable({ title, description }: { title: string; description: string }) {
  return (
    <Empty className="border border-dashed">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icons.fingerprints />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
