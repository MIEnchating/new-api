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
import { useMutation } from '@tanstack/react-query'
import { UserPlus } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { formatQuota } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  backfillAffiliateRelation,
  type AffiliateBackfillRequest,
  type AffiliateBackfillResult,
} from './backfill-api'
import { affiliateBackfillSchema } from './lib/backfill-schema'

interface BackfillDialogProps {
  onSuccess: () => void | Promise<void>
  disabled?: boolean
}

export function AffiliateBackfillDialog(props: BackfillDialogProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<AffiliateBackfillResult | null>(null)
  const [input, setInput] = useState<AffiliateBackfillRequest | null>(null)
  const form = useForm<AffiliateBackfillRequest>({
    resolver: zodResolver(affiliateBackfillSchema),
    defaultValues: { reason: '' },
  })
  const mutation = useMutation({
    mutationFn: async (request: {
      input: AffiliateBackfillRequest
      preview: boolean
    }) => {
      const response = requireServerSuccess(
        await backfillAffiliateRelation(request.input, request.preview)
      )
      if (!response.data) {
        throw new Error(t('Failed to backfill referral rewards'))
      }
      return response.data
    },
    onError: (error) =>
      handleServerError(error, t('Failed to backfill referral rewards')),
  })

  const handleOpenChange = (value: boolean) => {
    if (mutation.isPending) return
    setOpen(value)
    if (!value) {
      form.reset()
      setPreview(null)
      setInput(null)
    }
  }

  const handlePreview = async (value: AffiliateBackfillRequest) => {
    try {
      const result = await mutation.mutateAsync({ input: value, preview: true })
      setInput(value)
      setPreview(result)
    } catch {
      // The mutation displays the server's error while retaining the form.
    }
  }

  const handleConfirm = async () => {
    if (!input) return
    try {
      const result = await mutation.mutateAsync({ input, preview: false })
      toast.success(
        t(
          'Referral rewards backfilled: inviter {{inviter}}, invited user {{invitee}}',
          {
            inviter: formatQuota(
              result.registration_quota +
                result.first_topup_quota +
                result.wallet_usage_quota
            ),
            invitee: formatQuota(result.invitee_quota),
          }
        )
      )
      setPreview(null)
      setInput(null)
      form.reset()
      setOpen(false)
      await props.onSuccess()
    } catch {
      // Retrying is safe: the backend deduplicates all reward events.
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={handleOpenChange}
        title={t('Backfill referral rewards')}
        description={t(
          'Bind a missing inviter and credit unpaid registration, first top-up and settled wallet usage rewards at current rates. Existing inviters cannot be replaced.'
        )}
        contentClassName='sm:max-w-lg'
        showCloseButton={!mutation.isPending}
        trigger={
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={props.disabled}
            className='min-h-11 max-w-full whitespace-normal'
          >
            <UserPlus aria-hidden='true' />
            {t('Backfill referral rewards')}
          </Button>
        }
        footer={
          <>
            <Button
              variant='outline'
              disabled={mutation.isPending}
              onClick={() => handleOpenChange(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='submit'
              form='affiliate-backfill-form'
              disabled={mutation.isPending}
            >
              {mutation.isPending ? t('Processing...') : t('Preview')}
            </Button>
          </>
        }
      >
        <form
          id='affiliate-backfill-form'
          onSubmit={form.handleSubmit(handlePreview)}
          className='space-y-4'
        >
          <Field>
            <FieldLabel htmlFor='affiliate-inviter-id'>
              {t('Inviter ID')}
            </FieldLabel>
            <Input
              id='affiliate-inviter-id'
              type='number'
              min={1}
              step={1}
              disabled={mutation.isPending}
              aria-invalid={!!form.formState.errors.inviter_id}
              {...form.register('inviter_id', { valueAsNumber: true })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor='affiliate-invitee-id'>
              {t('Invited user ID')}
            </FieldLabel>
            <Input
              id='affiliate-invitee-id'
              type='number'
              min={1}
              step={1}
              disabled={mutation.isPending}
              aria-invalid={!!form.formState.errors.invitee_id}
              {...form.register('invitee_id', { valueAsNumber: true })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor='affiliate-backfill-reason'>
              {t('Reason')}
            </FieldLabel>
            <Textarea
              id='affiliate-backfill-reason'
              maxLength={200}
              disabled={mutation.isPending}
              aria-invalid={!!form.formState.errors.reason}
              {...form.register('reason')}
            />
          </Field>
          {Object.keys(form.formState.errors).length > 0 ? (
            <p role='alert' className='text-destructive text-sm'>
              {t(
                'Enter different positive user IDs and a reason of 2 to 200 characters.'
              )}
            </p>
          ) : null}
        </form>
      </Dialog>
      <ConfirmDialog
        open={preview !== null}
        onOpenChange={(value) => {
          if (!value && !mutation.isPending) setPreview(null)
        }}
        title={t('Confirm referral backfill')}
        desc={t(
          'Only unpaid rewards will be credited. Unverifiable usage is skipped. The final amount is recalculated when confirmed.'
        )}
        confirmText={t('Confirm')}
        isLoading={mutation.isPending}
        handleConfirm={() => void handleConfirm()}
      >
        {preview ? (
          <dl className='space-y-2 text-sm [overflow-wrap:anywhere]'>
            {[
              [
                t('Inviter'),
                `${preview.inviter_username} (ID: ${preview.inviter_id})`,
              ],
              [
                t('Invited User'),
                `${preview.invitee_username} (ID: ${preview.invitee_id})`,
              ],
              [
                t('Registration reward'),
                formatQuota(preview.registration_quota),
              ],
              [
                t('First top-up rebate'),
                formatQuota(preview.first_topup_quota),
              ],
              [
                t('Wallet usage commission'),
                formatQuota(preview.wallet_usage_quota),
              ],
              [t('Invited user bonus'), formatQuota(preview.invitee_quota)],
            ].map(([label, value]) => (
              <div key={label} className='flex justify-between gap-3'>
                <dt>{label}</dt>
                <dd className='text-end font-medium'>{value}</dd>
              </div>
            ))}
            {preview.unverified_logs > 0 ? (
              <p role='status' className='text-muted-foreground'>
                {t(
                  '{{count}} usage records could not be verified and will be skipped.',
                  { count: preview.unverified_logs }
                )}
              </p>
            ) : null}
          </dl>
        ) : null}
      </ConfirmDialog>
    </>
  )
}
