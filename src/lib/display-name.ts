// What to call a user: their name, or their @slug if they haven't given one.
export const displayName = (user: { name: string | null; slug: string }) => user.name?.trim() || `@${user.slug}`
