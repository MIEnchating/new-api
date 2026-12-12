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
import { CrownIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { ChartNoAxesColumnIncreasing } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatCurrencyFromUSD } from '@/lib/currency'
import { formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'

import { LotteryGift } from './lottery-gift'
import type { lotteryOdds } from './lottery-odds'
import type { LotteryPrize } from './types'

function customPrizeName(prize: LotteryPrize): string | undefined {
  const name = prize.name?.trim()
  if (
    name &&
    name !== prize.type &&
    name !== `${prize.amount} USD` &&
    name !== 'No prize'
  ) {
    return name
  }
}

export function LotteryPrizeShowcase(props: {
  prizes: LotteryPrize[]
  odds: ReturnType<typeof lotteryOdds>
  pityEnabled: boolean
  drawing: boolean
  batch: boolean
  prizeType?: string
  revealedQuota?: number
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const percent = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 2,
  })
  const formatAmount = (amount: number) =>
    formatCurrencyFromUSD(amount, { locale, abbreviate: false })

  const grandPrize = props.odds.grandPrize
  const grandPrizeName = grandPrize && customPrizeName(grandPrize)
  const revealedQuota = props.revealedQuota
  const revealed = revealedQuota !== undefined
  const won = (revealedQuota ?? 0) > 0
  const restingPhase = revealed ? 'revealed' : 'idle'
  const phase = props.drawing ? 'drawing' : restingPhase
  const hasStage = Boolean(grandPrize) || phase !== 'idle'
  const jackpot =
    won && !props.batch && props.odds.grandPrizeTypes.has(props.prizeType ?? '')
  let heading = t('Grand prize')
  let amount = grandPrize && formatAmount(grandPrize.amount)
  if (props.drawing) {
    amount = t('Drawing...')
  } else if (revealed) {
    amount = won ? formatQuota(revealedQuota) : t('No prize this time')
    if (props.batch) heading = t('Batch draw results')
    else if (!jackpot) heading = won ? t('Won') : t('Result')
  }

  return (
    <div className='relative flex h-full min-w-0 items-center justify-center'>
      {hasStage && (
        <div className='relative w-[53%] max-w-72 shrink-0'>
          <div
            aria-hidden='true'
            className={cn('lottery-orbit', jackpot && 'lottery-jackpot')}
          />
          <LotteryGift drawing={props.drawing} revealed={revealed} won={won} />
        </div>
      )}
      <div className='relative flex min-w-0 flex-1 flex-col items-center gap-3 text-center [overflow-wrap:anywhere]'>
        {hasStage && (
          <div
            data-testid='lottery-prize-stage'
            data-state={phase}
            aria-busy={props.drawing}
            className='flex min-h-18 w-full flex-col items-center justify-center gap-1.5 @min-[46rem]/lottery:min-h-24'
          >
            {!props.drawing && (
              <h3 className='flex flex-wrap items-center justify-center gap-x-1.5 text-sm font-semibold text-blue-950 dark:text-blue-100'>
                {(!revealed || jackpot) && (
                  <HugeiconsIcon
                    icon={CrownIcon}
                    aria-hidden='true'
                    className='size-5 fill-amber-300 text-amber-600 dark:text-amber-400'
                  />
                )}
                {heading}
              </h3>
            )}
            <div
              key={phase}
              className={cn(
                'max-w-full',
                revealed &&
                  'motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75 motion-safe:duration-300'
              )}
            >
              <p
                className={cn(
                  'font-bold tracking-tight text-blue-950 tabular-nums dark:text-blue-50',
                  props.drawing || (revealed && !won)
                    ? 'text-lg sm:text-xl'
                    : 'text-4xl leading-tight @min-[46rem]/lottery:text-5xl @min-[60rem]/lottery:text-6xl',
                  won && 'text-blue-700 dark:text-blue-200',
                  jackpot && 'text-amber-700 dark:text-amber-300',
                  props.drawing && 'motion-safe:animate-pulse'
                )}
              >
                {amount}
              </p>
              {phase === 'idle' && grandPrizeName && (
                <p className='mt-1 text-sm text-slate-600 dark:text-blue-100'>
                  {grandPrizeName}
                </p>
              )}
            </div>
          </div>
        )}
        <Dialog
          title={t('Draw probabilities')}
          description={
            <>
              {t(
                'These are the base odds for each draw, including no-prize outcomes.'
              )}
              {props.pityEnabled && (
                <>
                  {' '}
                  {t(
                    'When the guarantee triggers, the draw awards the highest-value prize with a positive probability.'
                  )}
                </>
              )}
            </>
          }
          headerClassName='pr-6'
          trigger={
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='bg-background/65 hover:bg-background h-auto min-h-9 max-w-full rounded-full px-3 py-1.5 text-xs [overflow-wrap:anywhere] whitespace-normal'
            >
              <ChartNoAxesColumnIncreasing
                data-icon='inline-start'
                aria-hidden='true'
              />
              {t('Draw probabilities')}
            </Button>
          }
        >
          <StaticDataTable
            data={props.prizes}
            getRowKey={(prize) => prize.type}
            tableProps={{ 'aria-label': t('Draw probabilities') }}
            columns={[
              {
                id: 'prize',
                header: t('Prize'),
                cellClassName: 'whitespace-normal break-words',
                cell: (prize) => {
                  const reward =
                    prize.amount > 0
                      ? formatAmount(prize.amount)
                      : t('No prize')
                  const name = customPrizeName(prize)
                  return name ? (
                    <>
                      <div>{name}</div>
                      <div className='text-muted-foreground text-xs'>
                        {reward}
                      </div>
                    </>
                  ) : (
                    reward
                  )
                },
              },
              {
                id: 'probability',
                header: t('Base odds'),
                className: 'text-end',
                cellClassName: 'text-end tabular-nums',
                cell: (prize) => percent.format(prize.probability / 100),
              },
              ...(props.pityEnabled
                ? [
                    {
                      id: 'long-run',
                      header: t('Long-run odds with guarantee'),
                      className: 'text-end whitespace-normal',
                      cellClassName: 'text-end font-medium tabular-nums',
                      cell: (_prize: LotteryPrize, index: number) =>
                        percent.format(props.odds.longRun[index]),
                    },
                  ]
                : []),
            ]}
          />
        </Dialog>
      </div>
    </div>
  )
}
