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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { CopyButton } from '@/components/copy-button'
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
import { TitledCard } from '@/components/ui/titled-card'
import {
  SecureVerificationDialog,
  useSecureVerification,
} from '@/features/auth/secure-verification'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

type QQLink = { id: string; group: string }
type BindingAction = { code: string } | { unlink: QQLink }
type BindingStatus = {
  group_enabled: boolean
  links: QQLink[]
}
type GroupCommandResponse = { success: boolean; data: { command: string } }
type BindingResponse = { success: boolean; data: BindingStatus }

const path = '/api/user/qqbot'
const bindingSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{43}$/, 'Enter a valid QQ binding code.'),
})

export function QQBotBindingCard() {
  const userID = useAuthStore((state) => state.auth.user?.id)
  return userID ? <QQBindingForm key={userID} userID={userID} /> : null
}

function QQBindingForm({ userID }: { userID: number }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const verification = useSecureVerification()
  const form = useForm({
    resolver: zodResolver(bindingSchema),
    defaultValues: { code: '' },
  })
  const queryKey = ['qq-bot-account-binding', userID]
  const status = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      // React Query owns cancellation. A remount must not reuse the aborted GET.
      const response = await api.get<BindingResponse>(path, {
        signal,
        disableDuplicate: true,
      })
      return requireServerSuccess(response.data).data
    },
  })
  const {
    data: command,
    mutate: generate,
    isPending: generating,
    reset: clearCommand,
  } = useMutation({
    gcTime: 0,
    retry: false,
    meta: { errorToast: false },
    mutationFn: async () => {
      const response = await api.post<GroupCommandResponse>(
        `${path}/group-command`
      )
      return requireServerSuccess(response.data).data.command
    },
    onError: (error) => handleServerError(error),
  })
  useEffect(() => {
    if (!command) return
    const timeout = window.setTimeout(clearCommand, 5 * 60 * 1000)
    return () => window.clearTimeout(timeout)
  }, [command, clearCommand])
  const change = useMutation({
    gcTime: 0,
    retry: false,
    meta: { errorToast: false },
    mutationFn: async (input: BindingAction & { proof: string }) => {
      const config = { headers: { 'X-Security-Proof': input.proof } }
      const response =
        'code' in input
          ? await api.post<BindingResponse>(path, { code: input.code }, config)
          : await api.delete<BindingResponse>(path, {
              ...config,
              data: { binding_id: input.unlink.id },
            })
      return requireServerSuccess(response.data).data
    },
  })

  const binding = status.data
  const links = binding?.links ?? []
  if (!binding?.group_enabled && !links.length) return null
  const busy =
    generating ||
    change.isPending ||
    form.formState.isSubmitting ||
    verification.dialogProps.state.phase !== 'idle'
  const linkLabel = (link: QQLink) =>
    link.group
      ? t('Group reference {{group}}', { group: link.group })
      : t('Legacy QQ binding')

  const updateBinding = async (action: BindingAction) => {
    try {
      const proof =
        'code' in action
          ? await verification.requestVerification({
              scope: 'account.binding.bind',
              context: { provider: 'qq_bot', code: action.code },
              title: t('Bind QQ account'),
            })
          : await verification.requestVerification({
              scope: 'qq_bot.account.unbind',
              context: { binding_id: action.unlink.id },
              title: t('Unbind QQ account'),
              description: linkLabel(action.unlink),
            })
      if (!proof) return
      const updated = await change.mutateAsync({
        ...action,
        proof: proof.proof_token,
      })
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData<BindingStatus>(queryKey, updated)
      clearCommand()
      form.reset()
      toast.success(
        'code' in action ? t('Binding successful') : t('QQ account unbound.')
      )
    } catch (error) {
      handleServerError(error)
    } finally {
      change.reset()
    }
  }

  return (
    <TitledCard
      title={t('QQ Bot')}
      description={
        binding?.group_enabled
          ? t(
              'Generate a command, then mention the bot in your QQ group and send the command.'
            )
          : undefined
      }
    >
      {links.length > 0 && (
        <div className='mb-4 space-y-2'>
          <p className='text-muted-foreground text-sm'>
            {t(
              'To check a group reference, mention the bot and send “unbind”. Only the selected binding will be removed.'
            )}
          </p>
          <ul className='divide-y'>
            {links.map((link) => (
              <li
                key={link.id}
                className='flex items-center justify-between gap-2 py-2 text-sm'
              >
                <span className='min-w-0 break-all'>{linkLabel(link)}</span>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={busy}
                  onClick={() => void updateBinding({ unlink: link })}
                >
                  {t('Unbind')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {binding?.group_enabled && (
        <div className='mb-4 space-y-2'>
          <Button
            type='button'
            variant='outline'
            disabled={busy}
            onClick={() => {
              form.reset()
              generate()
            }}
          >
            {command
              ? t('Regenerate group command')
              : t('Generate group command')}
          </Button>
          {command && (
            <div
              className='bg-muted flex items-center gap-2 rounded-md py-1 pr-1 pl-3'
              aria-live='polite'
            >
              <code className='min-w-0 flex-1 text-sm break-all select-all'>
                {command}
              </code>
              <CopyButton value={command} />
            </div>
          )}
          <p className='text-muted-foreground text-sm'>
            {t(
              'Return to this browser within 5 minutes. Only enter the code sent in reply to your own command. Never send a command someone else gave you.'
            )}
          </p>
        </div>
      )}
      {binding?.group_enabled && (
        <Form {...form}>
          <form
            className='flex flex-wrap items-end gap-3'
            onSubmit={form.handleSubmit(({ code }) => updateBinding({ code }))}
          >
            <FormField
              control={form.control}
              name='code'
              render={({ field }) => (
                <FormItem className='min-w-0 flex-1'>
                  <FormLabel>{t('QQ binding code')}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      autoComplete='off'
                      autoCapitalize='none'
                      spellCheck={false}
                      type='password'
                      maxLength={43}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button type='submit' disabled={busy}>
              {t('Bind')}
            </Button>
          </form>
        </Form>
      )}
      <SecureVerificationDialog {...verification.dialogProps} />
    </TitledCard>
  )
}
