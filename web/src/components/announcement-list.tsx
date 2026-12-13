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
import { Check, Megaphone, Pin } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { LoadingState } from '@/components/loading-state'
import { RichContent } from '@/components/rich-content'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { getPreviewText } from '@/features/dashboard/lib/text'
import type { AnnouncementItem } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import {
  announcementCategory,
  SITE_NOTICE_KEY,
  compareAnnouncements,
  getAnnouncementKey,
  normalizeAnnouncementPins,
} from '@/lib/announcements'
import { cn } from '@/lib/utils'

const categoryColors = {
  default: 'border-border bg-muted/50 text-foreground',
  ongoing: 'border-info/30 bg-info/10 text-sky-800 dark:text-sky-300',
  success:
    'border-success/30 bg-success/10 text-emerald-800 dark:text-emerald-300',
  warning: 'border-warning/30 bg-warning/10 text-amber-900 dark:text-amber-300',
  error:
    'border-destructive/30 bg-destructive/10 text-red-800 dark:text-red-300',
} satisfies Record<NonNullable<AnnouncementItem['type']>, string>

interface AnnouncementListProps {
  category: string
  initialKey?: string
  unreadKeys: ReadonlySet<string>
  onRead: (key: string) => void
  announcements: AnnouncementItem[]
  notice: string
  loading: boolean
}

export function AnnouncementList(props: AnnouncementListProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [selectedKey, setSelectedKey] = useState(props.initialKey)
  const selectedEntry = useRef<HTMLButtonElement>(null)
  const systemLabel = t('System Notice')
  const entries = useMemo(() => {
    const items = normalizeAnnouncementPins(
      props.announcements,
      props.notice
    ).filter(
      (item) => !props.category || announcementCategory(item) === props.category
    )
    items.sort(compareAnnouncements)
    const siteNotice: AnnouncementItem = {
      content: props.notice,
      pinned: true,
      category: systemLabel,
    }
    if (props.notice && (!props.category || props.category === systemLabel)) {
      items.unshift(siteNotice)
    }
    const monthFormat = new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'long',
    })
    const dateFormat = new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
    })
    const fullFormat = new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })
    return items.map((item) => {
      const category = announcementCategory(item)
      const preview = getPreviewText(item.content, 120)
      const [firstLine, ...lines] = preview.split(/\n+/)
      const title = typeof item.title === 'string' ? item.title.trim() : ''
      const date =
        item.publishDate && Number.isFinite(Date.parse(item.publishDate))
          ? new Date(item.publishDate)
          : undefined
      return {
        key: item === siteNotice ? SITE_NOTICE_KEY : getAnnouncementKey(item),
        item,
        category,
        categoryClass: cn(
          'block h-5 min-w-0 max-w-full shrink truncate px-1.5 py-0 text-xs leading-[18px]',
          categoryColors[item.type ?? 'default']
        ),
        title,
        previewTitle: title || firstLine,
        summary:
          (title ? preview : lines.join(' ')) ||
          getPreviewText(item.extra ?? ''),
        month: date && !item.pinned ? monthFormat.format(date) : '',
        date: date && dateFormat.format(date),
        fullDate: date && fullFormat.format(date),
      }
    })
  }, [props.announcements, props.notice, props.category, locale, systemLabel])
  const selected =
    entries.find((entry) => entry.key === selectedKey) ??
    entries.find((entry) => props.unreadKeys.has(entry.key)) ??
    entries[0]

  useEffect(() => {
    selectedEntry.current?.scrollIntoView?.({ block: 'nearest' })
  }, [selected?.key])

  if (!selected) {
    return (
      <div className='grid flex-1 place-items-center overflow-auto'>
        {props.loading ? (
          <LoadingState className='min-h-0' />
        ) : (
          <EmptyState
            icon={Megaphone}
            title={t('No announcements at this time')}
            className='min-h-0'
          />
        )}
      </div>
    )
  }
  const { item, category } = selected
  const markdownClass = cn(
    'text-sm leading-relaxed [&_h1]:text-lg [&_h2]:text-base [&_h3]:text-base',
    '[&_blockquote]:rounded-r-lg [&_blockquote]:border-border [&_blockquote]:px-4 [&_blockquote]:py-2 [&_blockquote]:font-normal [&_blockquote]:not-italic',
    '[&_code]:text-[0.92em] [&_code]:font-normal',
    item.type === 'warning' &&
      '[&_blockquote]:border-warning [&_blockquote]:bg-warning/5'
  )
  return (
    <>
      <div className='flex max-h-[36%] min-w-0 shrink-0 flex-col gap-1 overflow-y-auto overscroll-contain border-b p-2 md:max-h-none md:w-[32%] md:border-r md:border-b-0 md:p-3'>
        {entries.map((entry, index) => (
          <div key={entry.key} className='min-w-0 shrink-0'>
            {entry.month && entry.month !== entries[index - 1]?.month && (
              <h3
                className={cn(
                  'text-muted-foreground px-2 pb-1 text-xs font-semibold',
                  index > 0 ? 'pt-3' : 'pt-1'
                )}
              >
                {entry.month}
              </h3>
            )}
            <Button
              ref={entry === selected ? selectedEntry : undefined}
              variant='ghost'
              aria-current={entry === selected}
              onClick={() => {
                setSelectedKey(entry.key)
                props.onRead(entry.key)
              }}
              className={cn(
                'h-auto w-full flex-col items-stretch gap-1 rounded-xl px-3 py-2 md:gap-1.5 md:py-2.5 text-left whitespace-normal [overflow-wrap:anywhere]',
                entry.item.pinned && 'border-primary/20 bg-primary/3',
                entry === selected &&
                  'border-primary/30 bg-primary/10 shadow-xs hover:bg-primary/10'
              )}
            >
              <span className='text-muted-foreground flex min-w-0 items-center gap-2 text-xs font-normal'>
                {entry.item.pinned && (
                  <Badge
                    variant='outline'
                    className='border-primary/25 bg-primary/5 h-5 gap-1 px-1.5 text-xs'
                  >
                    <Pin />
                    {t('Pinned announcement')}
                  </Badge>
                )}
                {entry.category && entry.key !== SITE_NOTICE_KEY && (
                  <Badge
                    variant='outline'
                    className={entry.categoryClass}
                    title={entry.category}
                  >
                    {entry.category}
                  </Badge>
                )}
                {entry.date && !entry.item.pinned && (
                  <time className='shrink-0' dateTime={entry.item.publishDate}>
                    {entry.date}
                  </time>
                )}
                {props.unreadKeys.has(entry.key) ? (
                  <span className='text-primary ms-auto inline-flex shrink-0 items-center gap-1 font-medium'>
                    <span className='bg-primary size-1.5 rounded-full' />
                    {t('Unread')}
                  </span>
                ) : (
                  <span className='ms-auto inline-flex shrink-0 items-center gap-1'>
                    <Check className='size-3' />
                    {t('Read')}
                  </span>
                )}
              </span>
              <span
                className={cn(
                  'truncate text-sm',
                  props.unreadKeys.has(entry.key)
                    ? 'font-semibold'
                    : 'text-muted-foreground font-normal'
                )}
              >
                {entry.previewTitle || t('Announcement')}
              </span>
              {entry.summary && (
                <span className='text-muted-foreground hidden text-xs leading-5 font-normal md:line-clamp-2'>
                  {entry.summary}
                </span>
              )}
            </Button>
          </div>
        ))}
      </div>
      <article
        key={selected.key}
        className='flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 md:p-6'
      >
        <div className='text-muted-foreground flex flex-wrap items-center gap-2 text-xs [overflow-wrap:anywhere]'>
          {category ? (
            <Badge
              variant='outline'
              className={selected.categoryClass}
              title={category}
            >
              {category}
            </Badge>
          ) : (
            t('Announcement')
          )}
          {selected.fullDate && (
            <>
              <span aria-hidden>·</span>
              <time dateTime={item.publishDate}>{selected.fullDate}</time>
            </>
          )}
          {item.pinned && (
            <Pin className='size-3.5' aria-label={t('Pinned announcement')} />
          )}
        </div>
        {selected.title && (
          <h3 className='text-lg leading-snug font-semibold [overflow-wrap:anywhere] md:text-xl'>
            {selected.title}
          </h3>
        )}
        <RichContent breaks className={markdownClass} content={item.content} />
        {item.extra && (
          <RichContent
            breaks
            content={item.extra}
            className={cn(markdownClass, 'text-muted-foreground border-t pt-4')}
          />
        )}
      </article>
    </>
  )
}
