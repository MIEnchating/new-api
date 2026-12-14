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
import { isAxiosError } from 'axios'
import { Check, Eye, EyeOff, Trash2, Undo2, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { formatTimestampToDate } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { usePublication } from '../hooks/use-publication'
import type { PublishedAnimation } from '../types'

export function AnimationStatus({
  item,
  className,
}: {
  item?: PublishedAnimation
  className?: string
}) {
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
  const { label, variant, className: tone } = variants[status]
  return (
    <StatusBadge
      label={label}
      variant={variant}
      className={cn(
        'max-w-[60%] shrink-0 gap-1.5 px-2 text-xs',
        tone,
        className
      )}
      showDot
      copyable={false}
    />
  )
}

export function PublicationStatus(props: {
  userId: number
  id: number
  children: ReactNode
}) {
  const publication = usePublication(props.userId, props.id, 'mine')
  if (
    isAxiosError(publication.error) &&
    publication.error.response?.status === 404
  ) {
    return props.children
  }
  if (publication.isError) return null
  return (
    <AnimationStatus item={publication.data} className='ml-auto max-w-full' />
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
  let Icon = hidden ? Eye : EyeOff
  if (!hidden && pending) Icon = Undo2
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
            : t('This animation will no longer appear in the gallery.')}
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

export function AnimationAttribution({ item }: { item: PublishedAnimation }) {
  const { t } = useTranslation()
  return (
    <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums'>
      {item.author_id != null && (
        <span>
          {t('User ID')} {item.author_id}
        </span>
      )}
      <span>{formatTimestampToDate(item.created_at).slice(0, 16)}</span>
    </div>
  )
}

export function DeleteAnimationAction(props: { item: PublishedAnimation }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const deletion = useMutation({
    retry: false,
    mutationFn: async () => {
      const response = await api.delete(
        `/api/animation-gallery/${props.item.id}/permanent`
      )
      requireServerSuccess(response.data)
    },
    onSuccess: async () => {
      setOpen(false)
      await client.invalidateQueries({ queryKey: ['animation-gallery'] })
    },
  })
  return (
    <>
      <Button
        size='sm'
        variant='destructive'
        className='relative z-20 h-8'
        disabled={deletion.isPending}
        onClick={() => {
          deletion.reset()
          setOpen(true)
        }}
      >
        <Trash2 aria-hidden />
        {t('Delete')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(value) => {
          if (!deletion.isPending) setOpen(value)
        }}
        title={t('Delete animation?')}
        desc={
          <div className='bg-muted/50 flex min-w-0 items-center gap-3 rounded-lg border p-2'>
            <img
              alt=''
              src={props.item.cover}
              className='aspect-video w-24 shrink-0 rounded-md bg-slate-950 object-contain'
            />
            <div className='min-w-0 space-y-1'>
              <div className='text-foreground font-medium wrap-anywhere'>
                {props.item.title}
              </div>
              <AnimationAttribution item={props.item} />
            </div>
          </div>
        }
        destructive
        confirmText={t('Delete permanently')}
        isLoading={deletion.isPending}
        handleConfirm={() => deletion.mutate()}
      >
        <p className='text-muted-foreground text-sm'>
          {t(
            'The video, preview, source code and prompt will be permanently deleted from the server. This cannot be undone.'
          )}
        </p>
        {deletion.isError && (
          <p role='alert' className='text-destructive text-sm'>
            {t('Could not delete the animation.')}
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
          queryKey[2] !== 'review' || queryKey[3] === 'list',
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
