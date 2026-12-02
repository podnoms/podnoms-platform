// Who a show is by, as the site's pages say: its owner's @slug, the account's
// identity on the site, as in its address and @mentions, so every byline
// reads alike. The author the owner gives a show (showCredit, still loaded
// with it) isn't shown for now. Feeds and directories use showAuthor instead,
// which falls back to the name, as an @slug isn't a name to podcast apps.
export function showByline(show: { ownerSlug: string }) {
  return `@${show.ownerSlug}`
}
