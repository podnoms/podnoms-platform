import { useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Switch } from '~/components/ui/switch'
import { saveMessageNotificationPrefs } from '~/functions/messages'

type Prefs = { inboxMessages: boolean; pushMessages: boolean; appPushMessages: boolean; emailMessages: boolean }

const options: { pref: keyof Prefs; label: string; description: string }[] = [
  {
    pref: 'inboxMessages',
    label: 'Notifications menu',
    description: 'In the bell at the top, once for each conversation until you read it.',
  },
  {
    pref: 'pushMessages',
    label: 'Desktop notifications',
    description: "On the browsers you've turned them on in, while you don't have the site open.",
  },
  { pref: 'appPushMessages', label: 'The app', description: "On your phone, while you aren't using the app." },
  {
    pref: 'emailMessages',
    label: 'Email',
    description: "If a message is still unread after 10 minutes and you aren't on the site. Once until you read it.",
  },
]

// How the user hears about direct messages while they're away (see
// message-notifications.server.ts). The unread count by Messages is always there.
export function MessageNotificationSettings({ prefs, onChange }: { prefs: Prefs; onChange: () => Promise<void> }) {
  const [error, setError] = useState<string>()

  async function toggle(pref: keyof Prefs, value: boolean) {
    setError(undefined)
    try {
      await saveMessageNotificationPrefs({ data: { ...prefs, [pref]: value } })
      await onChange()
    } catch {
      setError('Something went wrong saving that. Please try again.')
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Messages</CardTitle>
        <CardDescription>How you hear about new messages. Messages in the top bar always shows how many are unread.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="xl:grid xl:grid-cols-2">
          {options.map(({ pref, label, description }) => (
            <Field key={pref} orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={pref}>{label}</FieldLabel>
                <FieldDescription>{description}</FieldDescription>
              </FieldContent>
              <Switch id={pref} checked={prefs[pref]} onCheckedChange={(value) => void toggle(pref, value)} />
            </Field>
          ))}
          {error && <FieldError>{error}</FieldError>}
        </FieldGroup>
      </CardContent>
    </Card>
  )
}
