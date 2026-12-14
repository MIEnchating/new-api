/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { zodResolver } from '@hookform/resolvers/zod'
import { Pencil, Trash2, UserPlus, Users, Wallet } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { DataTableRowActionMenu } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from '@/components/ui/card'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import {
  SecureVerificationDialog,
  useSecureVerification,
} from '@/features/auth/secure-verification'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import {
  type IssuedPassword,
  type TeamChange,
  type TeamDetails,
  updateTeam,
} from './api'
import { subaccountSchema } from './lib/form'
import { SubaccountList } from './subaccount-list'

type Confirmation = { title: string; desc: string; change: TeamChange }
type TeamPanelProps = {
  team: TeamDetails
  onRename: () => void
  onExit: () => void
  onRefresh: () => Promise<unknown>
}

export function TeamPanel(props: TeamPanelProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { team } = props
  const accounts = team.subaccounts ?? []
  const verification = useSecureVerification()
  const [confirmation, confirm] = useState<Confirmation>()
  const [issued, setIssued] = useState<IssuedPassword>()
  const [busy, setBusy] = useState(false)
  const form = useForm({
    resolver: zodResolver(subaccountSchema),
    defaultValues: { username: '' },
  })
  async function apply(change: TeamChange, title: string) {
    setBusy(true)
    confirm(undefined)
    try {
      let proof: string | undefined
      if (change.action !== 'disable') {
        const verified = await verification.requestVerification({
          scope: 'team.manage',
          context: { team_id: team.id, ...change },
          title,
        })
        if (!verified) return
        proof = verified.proof_token
      }
      // Keep initial passwords out of the query and mutation caches.
      const result = await updateTeam(team.id, change, proof)
      if (change.action === 'disband') {
        props.onExit()
        return
      }
      if (result) {
        setIssued(result)
        form.reset()
      }
      await props.onRefresh()
    } catch (error) {
      handleServerError(error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className='grid min-w-0 grid-cols-1 items-start gap-4 @4xl:grid-cols-[clamp(17rem,30%,22rem)_minmax(0,1fr)]'>
        <Card data-card-hover='false' className='gap-4 p-4 sm:p-5'>
          <CardHeader className='flex items-center gap-3 px-0'>
            <IconBadge tone='primary' size='lg'>
              <Users />
            </IconBadge>
            <h3 className='min-w-0 flex-1 text-lg font-semibold break-all'>
              {team.name}
            </h3>
            <DataTableRowActionMenu ariaLabel={t('More actions')}>
              <DropdownMenuItem disabled={busy} onClick={props.onRename}>
                <Pencil />
                {t('Rename')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant='destructive'
                disabled={busy}
                onClick={() =>
                  confirm({
                    title: t('Disband team'),
                    desc: t(
                      'Disband {{name}}? All its subaccounts will permanently lose access.',
                      { name: team.name }
                    ),
                    change: { action: 'disband' },
                  })
                }
              >
                <Trash2 />
                {t('Disband team')}
              </DropdownMenuItem>
            </DataTableRowActionMenu>
          </CardHeader>
          <dl className='from-primary/10 to-primary/5 rounded-xl bg-linear-to-br p-4'>
            <dt className='text-muted-foreground flex items-center gap-2'>
              <Wallet aria-hidden='true' className='text-primary size-4' />
              {t('Shared balance')}
            </dt>
            <dd className='mt-1.5 text-2xl font-semibold tracking-tight break-all tabular-nums'>
              {formatQuota(team.quota)}
            </dd>
          </dl>
          <CardDescription className='text-sm/relaxed'>
            {t(
              'Subaccounts sign in separately and manage their own API keys. All charges come from your balance.'
            )}
          </CardDescription>
        </Card>
        <Card
          data-card-hover='false'
          className='@container/accounts min-w-0 gap-0 self-stretch py-0'
        >
          <CardHeader className='flex flex-col gap-3 border-b p-4 sm:px-5 @2xl/accounts:flex-row @2xl/accounts:items-start @2xl/accounts:justify-between'>
            <div className='flex min-h-8 shrink-0 items-center gap-2'>
              <h3 className='text-base font-semibold'>{t('Subaccounts')}</h3>
              <Badge variant='secondary' className='tabular-nums'>
                {formatNumber(accounts.length, locale)}
              </Badge>
            </div>
            <Form {...form}>
              <form
                aria-label={t('Create subaccount')}
                className='flex w-full flex-col items-stretch gap-2 @md/accounts:flex-row @md/accounts:items-start @2xl/accounts:w-auto'
                onSubmit={form.handleSubmit(({ username }) =>
                  apply({ action: 'create', username }, t('Create subaccount'))
                )}
              >
                <FormField
                  control={form.control}
                  name='username'
                  render={({ field }) => (
                    <FormItem className='min-w-0 flex-1 @2xl/accounts:w-56 @2xl/accounts:flex-none'>
                      <FormLabel className='sr-only'>{t('Username')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          disabled={busy}
                          placeholder={t('Username')}
                          autoComplete='off'
                          autoCapitalize='none'
                          spellCheck={false}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <Button type='submit' disabled={busy}>
                  <UserPlus />
                  {t('Create subaccount')}
                </Button>
              </form>
            </Form>
          </CardHeader>
          <CardContent className='grid min-w-0 flex-1 items-center px-4 sm:px-5'>
            <SubaccountList
              accounts={accounts}
              busy={busy}
              onDisable={(account) =>
                confirm({
                  title: t('Disable subaccount'),
                  desc: t(
                    'Disable {{name}}? Sign-in and API keys will stop working.',
                    { name: account.username }
                  ),
                  change: { action: 'disable', user_id: account.user_id },
                })
              }
              onEnable={(account) =>
                void apply(
                  { action: 'enable', user_id: account.user_id },
                  t('Enable subaccount')
                )
              }
              onReissue={(account) =>
                void apply(
                  { action: 'reissue', user_id: account.user_id },
                  t('Regenerate initial password')
                )
              }
            />
          </CardContent>
        </Card>
      </div>
      {confirmation && (
        <ConfirmDialog
          open
          destructive
          title={confirmation.title}
          desc={confirmation.desc}
          onOpenChange={(open) => {
            if (!open) confirm(undefined)
          }}
          handleConfirm={() =>
            void apply(confirmation.change, confirmation.title)
          }
        />
      )}
      {issued && (
        <Dialog
          open
          title={t('Initial password for {{name}}', { name: issued.username })}
          description={t(
            'Copy this password now. It is shown once, expires in 24 hours and must be changed at first sign-in.'
          )}
          onOpenChange={(open) => {
            if (!open) setIssued(undefined)
          }}
          contentClassName='sm:max-w-md'
        >
          <div className='bg-muted flex items-center gap-2 rounded-lg p-3'>
            <code className='flex-1 break-all select-all'>
              {issued.password}
            </code>
            <CopyButton
              value={issued.password}
              aria-label={t('Copy password')}
            />
          </div>
        </Dialog>
      )}
      <SecureVerificationDialog {...verification.dialogProps} />
    </>
  )
}
