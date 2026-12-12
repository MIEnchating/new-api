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
import {
  Coins01Icon,
  CrownIcon,
  FastForwardIcon,
  GiftIcon,
  Ticket01Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { LotteryDraw } from './types'

interface LotteryBatchResultsProps {
  draws: LotteryDraw[]
  grandPrizeTypes: Set<string>
  open: boolean
  onOpenChange: (open: boolean) => void
  reduceMotion: boolean
  total: number
}

export function LotteryBatchResults(props: LotteryBatchResultsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const count = props.draws.length
  const tenDraws = count === 10
  // Keep the total hidden until the final card finishes its entrance.
  const [shown, setShown] = useState<number | null>(0)
  const revealing = tenDraws && !props.reduceMotion && shown !== null

  useEffect(() => {
    if (!props.open || !revealing) return
    const lastCard = shown === count
    const timer = setTimeout(
      () => setShown(lastCard ? null : shown + 1),
      lastCard ? 360 : 190
    )
    return () => clearTimeout(timer)
  }, [count, props.open, revealing, shown])

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Batch draw results')}
      contentClassName={tenDraws ? 'gap-4 sm:max-w-3xl' : undefined}
      headerClassName='pr-7'
      titleClassName='text-xl font-bold tracking-tight'
      description={
        <span
          role='status'
          aria-live='polite'
          aria-busy={revealing}
          className='tabular-nums'
        >
          {revealing ? (
            <>
              {t('Drawing...')} {formatNumber(shown, locale)} /{' '}
              {formatNumber(count, locale)}
            </>
          ) : (
            t('Completed {{count}} draws · Total reward: {{amount}}', {
              count,
              amount: formatQuota(props.total),
            })
          )}
        </span>
      }
      footerClassName='flex-row justify-end sm:py-4'
      footer={
        <Button
          className='min-h-10 min-w-24'
          onClick={() => {
            if (revealing) setShown(null)
            else props.onOpenChange(false)
          }}
        >
          {revealing && (
            <HugeiconsIcon
              icon={FastForwardIcon}
              data-icon='inline-start'
              aria-hidden='true'
            />
          )}
          {revealing ? t('Skip animation') : t('Close')}
        </Button>
      }
    >
      <ol
        aria-busy={revealing}
        className={cn(
          'grid gap-2',
          tenDraws ? 'grid-cols-2 sm:grid-cols-5 sm:gap-3' : 'sm:grid-cols-2'
        )}
      >
        {props.draws.map((draw, index) => {
          const number = t('Draw {{number}}', {
            number: formatNumber(index + 1, locale),
          })
          if (revealing && index >= shown) {
            return (
              <li
                key={draw.id}
                aria-hidden='true'
                className='lottery-card-back flex min-h-22 items-center justify-center gap-2 rounded-2xl border border-dashed border-blue-300/60 text-sm font-medium text-blue-700/70 sm:min-h-40 sm:flex-col dark:border-blue-300/20 dark:text-blue-200/70'
              >
                <HugeiconsIcon icon={GiftIcon} className='size-5 sm:size-8' />
                {number}
              </li>
            )
          }
          const won = draw.quota > 0
          const jackpot = won && props.grandPrizeTypes.has(draw.prize)
          if (!tenDraws) {
            return (
              <li
                key={draw.id}
                data-testid='lottery-batch-result'
                className={cn(
                  'flex min-w-0 items-center justify-between gap-3 rounded-xl p-3 text-sm',
                  won ? 'bg-primary/5' : 'bg-muted/50 text-muted-foreground',
                  jackpot &&
                    'bg-amber-400/15 text-amber-800 dark:text-amber-300'
                )}
              >
                <span>{number}</span>
                <strong className='text-end [overflow-wrap:anywhere] tabular-nums'>
                  {won
                    ? t('Won {{amount}}', { amount: formatQuota(draw.quota) })
                    : t('No prize')}
                </strong>
              </li>
            )
          }
          let icon = Ticket01Icon
          if (won) icon = Coins01Icon
          if (jackpot) icon = CrownIcon
          return (
            <li
              key={draw.id}
              className='min-w-0'
              data-testid='lottery-batch-result'
            >
              <Card
                data-card-hover='false'
                className={cn(
                  revealing && 'lottery-result-card',
                  'mx-px flex h-full min-h-22 items-center justify-center gap-1 rounded-2xl border px-1 py-2 text-center ring-0 sm:min-h-40 sm:gap-3',
                  won
                    ? 'border-blue-200 bg-linear-to-b from-sky-50 to-blue-100/70 text-blue-800 dark:border-blue-300/20 dark:from-blue-400/15 dark:to-indigo-500/10 dark:text-blue-200'
                    : 'bg-muted/40 text-muted-foreground',
                  jackpot &&
                    'border-amber-300 from-yellow-50 to-amber-100 text-amber-900 dark:border-amber-300/50 dark:from-yellow-400/20 dark:to-orange-400/10 dark:text-amber-200'
                )}
              >
                <span className='text-xs font-medium [overflow-wrap:anywhere]'>
                  {number}
                </span>
                <div className='flex max-w-full items-center justify-center gap-1.5 sm:flex-col sm:gap-2'>
                  <HugeiconsIcon
                    aria-hidden='true'
                    icon={icon}
                    className={cn(
                      'size-5 shrink-0 sm:size-8',
                      jackpot &&
                        'fill-amber-300 text-amber-600 dark:text-amber-400'
                    )}
                  />
                  <strong
                    className={cn(
                      'min-w-0 [overflow-wrap:anywhere] tabular-nums',
                      won && 'text-lg sm:text-xl'
                    )}
                  >
                    {won ? formatQuota(draw.quota) : t('No prize')}
                  </strong>
                </div>
                {jackpot && (
                  <span className='rounded-full bg-amber-300/50 px-2 text-xs font-semibold dark:bg-amber-400/20'>
                    {t('Grand prize')}
                  </span>
                )}
              </Card>
            </li>
          )
        })}
      </ol>
    </Dialog>
  )
}
