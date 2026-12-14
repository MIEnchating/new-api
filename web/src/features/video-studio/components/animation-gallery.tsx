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
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  ChevronLeft,
  ChevronRight,
  GalleryHorizontalEnd,
  ListChecks,
  Play,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { Item, ItemActions, ItemGroup, ItemMedia } from '@/components/ui/item'
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from '@/components/ui/pagination'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import type { CollectionScope } from '../hooks/use-publication'
import type { PublishedAnimation } from '../types'
import { AnimationDetails } from './animation-details'
import { AnimationSettings } from './animation-settings'
import { AnimationStatus, VisibilityAction } from './visibility-action'

const PAGE_SIZE = 12

type CollectionProps = {
  userId: number
  page?: number
  work?: number
  review?: boolean
}

export function AnimationGallery(props: CollectionProps) {
  const { t } = useTranslation()
  return (
    <main
      aria-label={t('Animation gallery')}
      className='bg-muted/25 fixed inset-0 overflow-y-auto pt-16'
    >
      <div className='mx-auto w-full max-w-[1504px] px-4 py-4 sm:px-6 sm:py-5 lg:px-8'>
        <AnimationCollection {...props} manage={false} />
      </div>
    </main>
  )
}

export function MyAnimations(props: CollectionProps) {
  return <AnimationCollection {...props} manage />
}

function AnimationCover({
  cover,
  compact,
}: {
  cover: string
  compact?: boolean
}) {
  return (
    <div
      className={cn(
        'relative grid shrink-0 place-items-center overflow-hidden bg-slate-950',
        compact
          ? 'aspect-video w-24 rounded-lg @min-[32rem]:w-36'
          : 'aspect-[4/3]'
      )}
    >
      <img
        alt=''
        className='absolute inset-0 size-full scale-110 object-cover opacity-60 blur-xl'
        loading='lazy'
        src={cover}
      />
      <img
        alt=''
        className='absolute inset-0 size-full object-contain'
        loading='lazy'
        src={cover}
      />
      <span
        className={cn(
          'relative grid place-items-center rounded-full border border-white/40 bg-black/40 text-white transition-transform motion-safe:group-hover:scale-110',
          compact ? 'size-7 @min-[32rem]:size-8' : 'size-10'
        )}
      >
        <Play
          className={cn('fill-current', compact && 'size-3.5')}
          aria-hidden
        />
      </span>
    </div>
  )
}

function AnimationCollection(props: CollectionProps & { manage: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const navigate = useNavigate()
  const page = props.page ?? 1
  const review = Boolean(props.review)
  const mine = props.manage && !review
  const to = props.manage ? '/video-studio' : '/animation-gallery'
  const listSearch = {
    works: mine || undefined,
    review: review || undefined,
    page: props.page,
  }
  let scope: CollectionScope = 'gallery'
  if (mine) scope = 'mine'
  if (review) scope = 'review'
  const gallery = useQuery({
    queryKey: ['animation-gallery', props.userId, scope, page],
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await api.get('/api/animation-gallery', {
        params: { p: page, page_size: PAGE_SIZE, mine, review },
        signal,
        disableDuplicate: true,
      })
      return requireServerSuccess(response.data).data as {
        items: PublishedAnimation[]
        total: number
      }
    },
  })
  const items = gallery.data?.items ?? []
  const totalPages = Math.ceil((gallery.data?.total ?? 0) / PAGE_SIZE)
  const pagination =
    totalPages > 1 || page > 1 ? (
      <Pagination aria-label={t('Page')}>
        <PaginationContent className='gap-3'>
          <PaginationItem>
            <Button
              size={props.manage ? 'icon-sm' : 'sm'}
              variant='outline'
              aria-label={t('Previous page')}
              disabled={page === 1}
              onClick={() =>
                void navigate({ to, search: { ...listSearch, page: page - 1 } })
              }
            >
              {props.manage ? <ChevronLeft aria-hidden /> : t('Previous page')}
            </Button>
          </PaginationItem>
          <PaginationItem className='text-muted-foreground text-sm tabular-nums'>
            {formatNumber(page, locale)} /{' '}
            {formatNumber(Math.max(page, totalPages), locale)}
          </PaginationItem>
          <PaginationItem>
            <Button
              size={props.manage ? 'icon-sm' : 'sm'}
              variant='outline'
              aria-label={t('Next page')}
              disabled={page >= totalPages}
              onClick={() =>
                void navigate({ to, search: { ...listSearch, page: page + 1 } })
              }
            >
              {props.manage ? <ChevronRight aria-hidden /> : t('Next page')}
            </Button>
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    ) : null
  const content = (
    <div
      key={page}
      className={cn(
        '@container flex min-w-0 flex-col gap-4',
        !props.manage && 'px-1 pt-1 pb-2'
      )}
    >
      {props.work && (
        <AnimationDetails
          key={props.work}
          id={props.work}
          userId={props.userId}
          scope={scope}
          onClose={() =>
            void navigate({ to, search: listSearch, replace: true })
          }
        />
      )}
      {gallery.isPending ? <LoadingState /> : null}
      {gallery.isSuccess && !items.length ? (
        <EmptyState
          icon={review ? ListChecks : GalleryHorizontalEnd}
          title={
            review ? t('No animations pending review') : t('No animations yet')
          }
          description={
            mine
              ? t('Generate a preview, then choose Publish to gallery.')
              : undefined
          }
          className={cn(
            'bg-muted/20 rounded-xl border-dashed',
            props.manage ? 'min-h-48' : 'min-h-[calc(100dvh-8rem)]'
          )}
          bordered
        />
      ) : null}
      {props.manage && items.length > 0 && (
        <ItemGroup className='gap-0'>
          {items.map((item) => (
            <Item
              key={item.id}
              role='listitem'
              className='group hover:bg-muted/50 border-border/70 relative grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 rounded-none border-0 px-4 py-3 not-last:border-b @min-[32rem]:gap-x-4 @min-[32rem]:px-6 @min-[32rem]:py-4'
            >
              <Link
                to='/video-studio'
                search={{ ...listSearch, work: item.id }}
                aria-label={item.title}
                title={item.title}
                className='focus-visible:ring-ring absolute inset-0 z-10 focus-visible:ring-2 focus-visible:ring-inset'
              />
              <ItemMedia className='row-span-2 @min-[32rem]:row-span-3'>
                <AnimationCover cover={item.cover} compact />
              </ItemMedia>
              <div className='col-start-2 row-start-1 flex min-w-0 items-center gap-2 self-end'>
                <span className='truncate text-[15px] font-semibold'>
                  {item.title}
                </span>
                {mine && <AnimationStatus item={item} />}
              </div>
              <div className='col-span-2 col-start-1 row-start-3 min-w-0 @min-[32rem]:col-span-1 @min-[32rem]:col-start-2 @min-[32rem]:row-start-2'>
                <AnimationSettings work={item} compact />
              </div>
              <span className='text-muted-foreground col-start-2 row-start-2 self-start text-xs tabular-nums @min-[32rem]:row-start-3'>
                {formatTimestampToDate(item.created_at).slice(0, 16)}
              </span>
              <ItemActions className='col-start-3 row-start-3 justify-self-end @min-[32rem]:row-span-3 @min-[32rem]:row-start-1'>
                {mine && item.mine && item.review_status !== 'rejected' ? (
                  <VisibilityAction userId={props.userId} item={item} />
                ) : (
                  <span
                    aria-hidden
                    className='flex h-8 items-center gap-1 text-xs font-medium text-sky-700 sm:text-sm dark:text-sky-300'
                  >
                    {t('View details')} <ChevronRight className='size-4' />
                  </span>
                )}
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}
      {!props.manage && (
        <div className='grid min-w-0 grid-cols-1 gap-4 empty:hidden @min-[36rem]:grid-cols-2 @min-[60rem]:grid-cols-3 @min-[80rem]:grid-cols-4'>
          {items.map((item) => (
            <Card
              key={item.id}
              data-card-hover='false'
              className='group hover:border-primary/40 relative min-w-0 gap-0 overflow-hidden rounded-xl border py-0 shadow-xs ring-0 transition-colors'
            >
              <Link
                to={to}
                search={{ ...listSearch, work: item.id }}
                aria-label={item.title}
                className='focus-visible:ring-ring absolute inset-0 z-10 focus-visible:ring-2 focus-visible:ring-inset'
              />
              <AnimationCover cover={item.cover} />
              <CardHeader className='min-w-0 flex-1 grid-cols-1 content-start gap-2 rounded-none border-t px-4 py-3'>
                <CardTitle
                  title={item.title}
                  className='min-w-0 truncate text-[15px] font-semibold'
                >
                  {item.title}
                </CardTitle>
                <AnimationSettings work={item} />
                <div className='text-muted-foreground flex min-h-6 flex-wrap items-center justify-between gap-1 border-t pt-2 text-xs tabular-nums'>
                  <span>{formatTimestampToDate(item.created_at)}</span>
                </div>
              </CardHeader>
            </Card>
          ))}
        </div>
      )}
      {gallery.isError ? (
        <EmptyState
          title={t('Could not load the animation gallery.')}
          className='min-h-36'
          action={
            <Button variant='outline' onClick={() => void gallery.refetch()}>
              {t('Retry')}
            </Button>
          }
        />
      ) : null}
      {!props.manage && pagination}
    </div>
  )
  if (!props.manage) return content
  const Icon = review ? ListChecks : GalleryHorizontalEnd
  return (
    <Dialog
      open
      title={
        <>
          <Icon aria-hidden className='text-primary size-5' />
          {review ? t('Animation review') : t('My animations')}
        </>
      }
      headerActions={
        gallery.isSuccess && (
          <Badge
            variant='secondary'
            className='text-muted-foreground tabular-nums'
          >
            {review && t('Pending review')}{' '}
            {formatNumber(gallery.data.total, locale)}
          </Badge>
        )
      }
      onOpenChange={(open) => {
        if (!open) {
          void navigate({ to: '/video-studio', search: {}, replace: true })
        }
      }}
      contentClassName={cn(
        'gap-0 overflow-hidden p-0 sm:max-w-3xl sm:p-0 [&_[data-slot=dialog-close]]:top-3 [&_[data-slot=dialog-close]]:right-3',
        props.work && 'opacity-0'
      )}
      headerClassName='flex-row flex-wrap items-center border-b py-4 pr-12 pl-4 sm:pl-6'
      titleClassName='flex items-center gap-2 font-semibold'
      bodyClassName={items.length ? 'py-0' : 'p-4 sm:px-6'}
      footer={pagination}
      footerClassName='mx-0 mb-0 py-3 sm:mx-0 sm:mb-0 sm:py-3'
    >
      {content}
    </Dialog>
  )
}
