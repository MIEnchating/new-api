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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Eye, EyeOff, Undo2, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import { usePublication } from '../hooks/use-publication'
import type { PublishedAnimation } from '../types'

export function AnimationStatus({ item }: { item?: PublishedAnimation }) {
  const { t } = useTranslation()
  const status =
    item?.unpublished_at != null ? 'hidden' : (item?.review_status ?? 'pending')
  const variants = {
    hidden: {
      label: t('Unpublished'),
      variant: 'neutral',
      className: 'bg-muted',
    },
    approved: {
      label: t('Published'),
      variant: 'success',
      className: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    },
    pending: {
      label: t('Pending review'),
      variant: 'warning',
      className: 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
    },
    rejected: {
      label: t('Rejected'),
      variant: 'danger',
      className: 'bg-destructive/10',
    },
  } as const
  const { label, variant, className } = variants[status]
  return (
    <StatusBadge
      label={label}
      variant={variant}
      className={`max-w-[60%] shrink-0 gap-1.5 px-2 text-xs ${className}`}
      showDot
      copyable={false}
    />
  )
}

export function PublicationStatus(props: { userId: number; id: number }) {
  const publication = usePublication(props.userId, props.id, 'mine')
  return (
    <div className='ml-auto'>
      <AnimationStatus item={publication.data} />
    </div>
  )
}

export function VisibilityAction({
  userId,
  item,
}: {
  userId: number
  item: PublishedAnimation
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const hidden = item.unpublished_at != null
  const pending = item.review_status === 'pending'
  let action = pending ? t('Withdraw') : t('Unpublish')
  if (hidden) action = t('Republish')
  const visibility = useMutation({
    retry: false,
    mutationFn: async () => {
      const path = `/api/animation-gallery/${item.id}`
      const response = hidden
        ? await api.post(`${path}/publish`)
        : await api.delete(path)
      requireServerSuccess(response.data)
    },
    onSuccess: async () => {
      setOpen(false)
      await client.invalidateQueries({
        queryKey: ['animation-gallery', userId],
      })
    },
  })
  const Icon = hidden ? Eye : pending ? Undo2 : EyeOff
  return (
    <>
      <Button
        size='sm'
        className='relative z-20 h-8 px-3'
        variant={hidden ? 'default' : 'outline'}
        disabled={visibility.isPending}
        onClick={() => {
          visibility.reset()
          setOpen(true)
        }}
      >
        <Icon aria-hidden />
        {action}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          if (!visibility.isPending) setOpen(next)
        }}
        title={action}
        desc={<span className='wrap-anywhere'>{item.title}</span>}
        confirmText={action}
        destructive={!hidden}
        isLoading={visibility.isPending}
        handleConfirm={() => visibility.mutate()}
      >
        <p className='text-muted-foreground text-sm'>
          {hidden
            ? t(
                'An administrator must approve this animation again before it appears in the gallery.'
              )
            : t('This animation will only be visible to you.')}
        </p>
        {visibility.isError && (
          <p role='alert' className='text-destructive text-sm'>
            {hidden
              ? t('Could not publish the animation.')
              : t('Could not unpublish the animation.')}
          </p>
        )}
      </ConfirmDialog>
    </>
  )
}

export function ReviewActions(props: {
  item: PublishedAnimation
  onReviewed: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [decision, setDecision] = useState<'approved' | 'rejected' | null>(null)
  const review = useMutation({
    retry: false,
    mutationFn: async () => {
      const response = await api.post(
        `/api/animation-gallery/${props.item.id}/review/${decision}`
      )
      requireServerSuccess(response.data)
    },
    onSuccess: () => {
      setDecision(null)
      props.onReviewed()
      void client.invalidateQueries({
        queryKey: ['animation-gallery'],
        predicate: ({ queryKey }) =>
          queryKey[2] !== 'review' || queryKey.length === 4,
      })
    },
  })
  const label = decision === 'approved' ? t('Approve and publish') : t('Reject')
  return (
    <>
      <Button
        variant='outline'
        disabled={review.isPending}
        onClick={() => {
          review.reset()
          setDecision('rejected')
        }}
      >
        <X aria-hidden />
        {t('Reject')}
      </Button>
      <Button
        disabled={review.isPending}
        onClick={() => {
          review.reset()
          setDecision('approved')
        }}
      >
        <Check aria-hidden />
        {t('Approve and publish')}
      </Button>
      <ConfirmDialog
        open={decision !== null}
        onOpenChange={(open) => {
          if (!open && !review.isPending) setDecision(null)
        }}
        title={label}
        desc={<span className='wrap-anywhere'>{props.item.title}</span>}
        confirmText={label}
        destructive={decision === 'rejected'}
        isLoading={review.isPending}
        handleConfirm={() => review.mutate()}
      >
        {review.isError && (
          <p role='alert' className='text-destructive'>
            {t('Could not review the animation.')}
          </p>
        )}
      </ConfirmDialog>
    </>
  )
}
