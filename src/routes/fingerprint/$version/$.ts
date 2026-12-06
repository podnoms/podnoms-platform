import { createFileRoute } from '@tanstack/react-router'
import { fingerprintAsset } from '~/server/fingerprints.server'

// The browser fingerprinter's files (worker.js and its WebAssembly), from
// podnoms-fingerprint, for /fingerprints. Under the version the service has
// now, which names its exact files, so they're cached for good; any other
// version is a 404 (the page reloads for the new one).
export const Route = createFileRoute('/fingerprint/$version/$')({
  server: {
    handlers: {
      GET: async ({ params }) =>
        (await fingerprintAsset(params.version, params._splat ?? '')) ?? new Response('Not found', { status: 404 }),
    },
  },
})
