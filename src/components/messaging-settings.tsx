import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMessages } from '~/components/messages-provider'
import { Avatar, AvatarFallback, AvatarImage } from '~/components/ui/avatar'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '~/components/ui/field'
import { RadioGroup, RadioGroupItem } from '~/components/ui/radio-group'
import { Switch } from '~/components/ui/switch'
import { saveBlocked, saveMessagingPrefs } from '~/functions/messages'
import { displayName } from '~/lib/display-name'
import { initials } from '~/lib/format'
import { imageSrc } from '~/lib/images'
import type { MessagesFrom } from '~/lib/messages-schema'

const options: { value: MessagesFrom; label: string; description: string }[] = [
  { value: 'everyone', label: 'Everyone', description: 'Anyone signed in can start a conversation with you.' },
  {
    value: 'following',
    label: 'People whose shows you follow',
    description: 'Only the owners of shows you follow can start one.',
  },
  { value: 'nobody', label: 'No one', description: "No one can start a conversation with you. You can still start them." },
]

type Settings = {
  messagesFrom: MessagesFrom
  appearOffline: boolean
  blocked: { id: string; name: string | null; slug: string; image: string | null }[]
}

// Who may message the user, whether they show as online, and who they've
// blocked (see messages.server.ts and presence.server.ts).
export function MessagingSettings({ settings, onChange }: { settings: Settings; onChange: () => Promise<void> }) {
  const live = useMessages()
  const [error, setError] = useState<string>()

  async function save(change: Partial<Pick<Settings, 'messagesFrom' | 'appearOffline'>>) {
    setError(undefined)
    try {
      if (change.appearOffline !== undefined && live) {
        // Saves it, and updates the avatar's dot at once.
        await live.setAppearOffline(change.appearOffline)
      } else {
        // The avatar's menu may have changed appearing offline since this loaded.
        const appearOffline = live?.appearOffline ?? settings.appearOffline
        await saveMessagingPrefs({ data: { messagesFrom: settings.messagesFrom, appearOffline, ...change } })
      }
      await onChange()
    } catch {
      setError('Something went wrong saving that. Please try again.')
    }
  }

  async function unblock(userId: string) {
    setError(undefined)
    try {
      await saveBlocked({ data: { userId, blocked: false } })
      await onChange()
    } catch {
      setError('Something went wrong. Please try again.')
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Messages</CardTitle>
        <CardDescription>
          Once you've written to someone, they can always reply. Admins can always message you.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <FieldSet>
            <FieldLegend variant="label">Who can message you</FieldLegend>
            <RadioGroup value={settings.messagesFrom} onValueChange={(value) => void save({ messagesFrom: value as MessagesFrom })}>
              {options.map((option) => (
                <Field key={option.value} orientation="horizontal">
                  <RadioGroupItem value={option.value} id={`messages-from-${option.value}`} />
                  <FieldContent>
                    <FieldLabel htmlFor={`messages-from-${option.value}`}>{option.label}</FieldLabel>
                    <FieldDescription>{option.description}</FieldDescription>
                  </FieldContent>
                </Field>
              ))}
            </RadioGroup>
          </FieldSet>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="appear-offline">Appear offline</FieldLabel>
              <FieldDescription>Others see you as offline, even while you're here. Also in your avatar's menu.</FieldDescription>
            </FieldContent>
            <Switch
              id="appear-offline"
              checked={live?.appearOffline ?? settings.appearOffline}
              onCheckedChange={(value) => void save({ appearOffline: value })}
            />
          </Field>
          <FieldSet>
            <FieldLegend variant="label">Blocked</FieldLegend>
            {settings.blocked.length === 0 ? (
              <FieldDescription>You haven't blocked anyone. Block someone from your conversation with them.</FieldDescription>
            ) : (
              <ul className="flex flex-col gap-2">
                {settings.blocked.map((user) => (
                  <li key={user.id} className="flex items-center gap-3">
                    <Avatar className="size-8">
                      {user.image && <AvatarImage src={imageSrc(user.image, 32)} alt="" />}
                      <AvatarFallback className="text-xs">{initials(user.name, user.slug)}</AvatarFallback>
                    </Avatar>
                    <Link to="/$user" params={{ user: user.slug }} className="min-w-0 truncate text-sm hover:underline">
                      {displayName(user)}
                    </Link>
                    <Button variant="outline" size="sm" className="ml-auto" onClick={() => void unblock(user.id)}>
                      Unblock
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </FieldSet>
          {error && <FieldError>{error}</FieldError>}
        </FieldGroup>
      </CardContent>
    </Card>
  )
}
