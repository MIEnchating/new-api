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
import { UserPlus, Users } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item'
import { TitledCard } from '@/components/ui/titled-card'
import {
  SecureVerificationDialog,
  useSecureVerification,
} from '@/features/auth/secure-verification'
import { formatQuota } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import {
  type IssuedPassword,
  type TeamChange,
  type TeamDetails,
  updateTeam,
} from './api'
import { subaccountSchema } from './lib/form'

type Confirmation = { title: string; desc: string; change: TeamChange }
type TeamPanelProps = {
  team: TeamDetails
  onRename: () => void
  onExit: () => void
  onRefresh: () => Promise<unknown>
}

export function TeamPanel(props: TeamPanelProps) {
  const { t } = useTranslation()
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
      <TitledCard
        disableHoverEffect
        icon={<Users />}
        title={team.name}
        titleClassName='break-all'
        description={t(
          'Subaccounts sign in separately and manage their own API keys. All charges come from your balance.'
        )}
        action={
          <Button
            size='sm'
            variant='outline'
            disabled={busy}
            onClick={props.onRename}
          >
            {t('Rename')}
          </Button>
        }
      >
        <div className='bg-muted/50 mb-5 flex flex-wrap items-end justify-between gap-4 rounded-xl p-4'>
          <div>
            <p className='text-muted-foreground text-sm'>
              {t('Shared balance')}
            </p>
            <p className='mt-1 text-2xl font-semibold tabular-nums'>
              {formatQuota(team.quota)}
            </p>
          </div>
          <Form {...form}>
            <form
              className='flex flex-wrap items-start gap-2'
              onSubmit={form.handleSubmit(({ username }) =>
                apply({ action: 'create', username }, t('Create subaccount'))
              )}
            >
              <FormField
                control={form.control}
                name='username'
                render={({ field }) => (
                  <FormItem className='min-w-0 flex-1 sm:w-56'>
                    <FormLabel className='sr-only'>{t('Username')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        className='bg-background'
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
        </div>
        {accounts.length === 0 ? (
          <p className='text-muted-foreground py-6 text-center text-sm'>
            {t('No subaccounts yet')}
          </p>
        ) : (
          <ItemGroup className='gap-2'>
            {accounts.map((account) => {
              const blocked = account.status !== 1
              const pending = account.initial_password_expires_at > 0
              const state =
                blocked || account.disabled
                  ? t('Disabled')
                  : pending
                    ? t('Pending activation')
                    : t('Enabled')
              return (
                <Item
                  key={account.user_id}
                  role='listitem'
                  aria-label={account.username}
                  variant='outline'
                >
                  <ItemContent className='min-w-0 basis-40'>
                    <ItemTitle className='max-w-full'>
                      <span className='truncate'>{account.username}</span>
                      <Badge variant='secondary'>{state}</Badge>
                    </ItemTitle>
                    <ItemDescription>
                      {t('Used Quota')} · {formatQuota(account.used_quota)}
                    </ItemDescription>
                  </ItemContent>
                  {!blocked && (
                    <ItemActions className='flex-wrap'>
                      {pending && !account.disabled && (
                        <Button
                          size='sm'
                          variant='outline'
                          disabled={busy}
                          onClick={() =>
                            void apply(
                              { action: 'reissue', user_id: account.user_id },
                              t('Regenerate initial password')
                            )
                          }
                        >
                          {t('Regenerate initial password')}
                        </Button>
                      )}
                      {account.disabled ? (
                        <Button
                          size='sm'
                          variant='outline'
                          disabled={busy}
                          onClick={() =>
                            void apply(
                              { action: 'enable', user_id: account.user_id },
                              t('Enable subaccount')
                            )
                          }
                        >
                          {t('Enable')}
                        </Button>
                      ) : (
                        <Button
                          size='sm'
                          variant='outline'
                          disabled={busy}
                          onClick={() =>
                            confirm({
                              title: t('Disable subaccount'),
                              desc: t(
                                'Disable {{name}}? Sign-in and API keys will stop working.',
                                { name: account.username }
                              ),
                              change: {
                                action: 'disable',
                                user_id: account.user_id,
                              },
                            })
                          }
                        >
                          {t('Disable')}
                        </Button>
                      )}
                    </ItemActions>
                  )}
                </Item>
              )
            })}
          </ItemGroup>
        )}
        <div className='mt-5 flex justify-end border-t pt-4'>
          <Button
            size='sm'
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
            {t('Disband team')}
          </Button>
        </div>
      </TitledCard>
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
