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
import type { CellContext } from '@tanstack/react-table'
import { Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { textColorMap } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { UsageLog } from '../data/schema'
import { formatCacheRate, getCacheUsage, parseLogOther } from '../lib/format'
import { isDisplayableLogType } from '../lib/utils'

interface CacheUsageCellProps {
  usage: { cacheRead: number; totalInput: number; ratio: number }
  showLabel?: boolean
}

export function CacheUsageCell(props: CacheUsageCellProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { cacheRead, totalInput, ratio } = props.usage
  const percent = formatCacheRate(ratio, locale, 2)
  let tone: 'danger' | 'warning' | 'success' = 'danger'
  if (ratio >= 0.8) {
    tone = 'success'
  } else if (ratio >= 0.5) {
    tone = 'warning'
  }

  return (
    <div className='inline-flex items-center gap-2 text-xs'>
      {props.showLabel && (
        <span className='text-muted-foreground'>{t('Cache')}</span>
      )}
      <div className='w-22 shrink-0 space-y-0.5'>
        <div className='flex items-center justify-between gap-1 leading-none'>
          <span className={cn('tabular-nums', textColorMap[tone])}>
            {percent}
          </span>
          <Popover>
            <PopoverTrigger
              openOnHover
              delay={150}
              render={
                <Button
                  variant='ghost'
                  size='icon-xs'
                  className='text-muted-foreground size-6 sm:size-5'
                  aria-label={t('Cache')}
                />
              }
            >
              <Info className='size-3.5' aria-hidden='true' />
            </PopoverTrigger>
            <PopoverContent
              side='top'
              className='bg-foreground text-background w-max max-w-xs gap-0 px-3 py-2 text-xs'
            >
              <PopoverTitle className='sr-only'>{t('Cache')}</PopoverTitle>
              <dl className='grid grid-cols-[auto_auto] gap-x-2 gap-y-1 tabular-nums'>
                <dt>{t('Cache Read')}</dt>
                <dd>{formatNumber(cacheRead, locale)}</dd>
                <dt>{t('Total Input')}</dt>
                <dd>{formatNumber(totalInput, locale)}</dd>
              </dl>
            </PopoverContent>
          </Popover>
        </div>
        <Progress
          aria-hidden='true'
          value={ratio * 100}
          className={cn(
            '[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:rounded-full [&_[data-slot=progress-indicator]]:bg-current',
            textColorMap[tone]
          )}
        />
      </div>
    </div>
  )
}

export function LogCacheCell({ row }: CellContext<UsageLog, unknown>) {
  const log = row.original
  if (!isDisplayableLogType(log.type)) return null
  const other = parseLogOther(log.other)
  const usage =
    other?.cache_tokens == null ? null : getCacheUsage(log.prompt_tokens, other)
  return usage ? (
    <CacheUsageCell usage={usage} />
  ) : (
    <span className='text-muted-foreground'>–</span>
  )
}
