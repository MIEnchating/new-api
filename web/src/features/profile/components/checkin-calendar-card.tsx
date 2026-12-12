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
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
  CircleCheck,
  Info,
} from 'lucide-react'
import { useEffect, useState, useMemo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { AliyunCaptchaButton } from '@/components/aliyun-captcha'
import { Dialog } from '@/components/dialog'
import { Turnstile } from '@/components/turnstile'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardHeader,
  CardContent,
  CardDescription,
  CardFooter,
} from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  TooltipProvider,
} from '@/components/ui/tooltip'
import type { AliyunCaptchaConfig } from '@/features/auth/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import dayjs from '@/lib/dayjs'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getCheckinStatus, performCheckin } from '../api'
import type { CheckinRecord } from '../types'

interface CheckinCalendarCardProps {
  checkinEnabled: boolean
  aliyunCaptcha?: AliyunCaptchaConfig
  turnstileEnabled: boolean
  turnstileSiteKey: string
}

export function CheckinCalendarCard({
  checkinEnabled,
  aliyunCaptcha,
  turnstileEnabled,
  turnstileSiteKey,
}: CheckinCalendarCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.language)
  const [currentMonth, setCurrentMonth] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })
  const [checkinLoading, setCheckinLoading] = useState(false)
  const [turnstileModalVisible, setTurnstileModalVisible] = useState(false)
  const [captchaWidgetKey, setCaptchaWidgetKey] = useState(0)
  const [initialLoaded, setInitialLoaded] = useState(false)
  const [collapsed, setCollapsed] = useState<boolean>(false)

  const currentMonthStr = dayjs(currentMonth).format('YYYY-MM')

  // Fetch checkin status
  /* eslint-disable @tanstack/query/exhaustive-deps */
  const {
    data: checkinData,
    isLoading,
    isPlaceholderData,
    refetch,
  } = useQuery({
    queryKey: ['checkin-status', currentMonthStr],
    queryFn: async () => {
      const res = await getCheckinStatus(currentMonthStr)
      if (res.success && res.data) {
        return res.data
      }
      throw createServerError(res, t('Failed to fetch checkin status'))
    },
    enabled: checkinEnabled,
    staleTime: 30000,
    placeholderData: keepPreviousData,
  })
  /* eslint-enable @tanstack/query/exhaustive-deps */

  const checkinRecordsMap = useMemo(() => {
    const map: Record<string, number> = {}
    const records = checkinData?.stats?.records || []
    records.forEach((record: CheckinRecord) => {
      map[record.checkin_date] = record.quota_awarded
    })
    return map
  }, [checkinData?.stats?.records])

  const monthlyQuota = useMemo(() => {
    const records = checkinData?.stats?.records || []
    return records.reduce(
      (sum: number, record: CheckinRecord) => sum + (record.quota_awarded || 0),
      0
    )
  }, [checkinData?.stats?.records])

  const todayString = dayjs().format('YYYY-MM-DD')
  const checkedToday = checkinData?.stats?.checked_in_today === true
  const todayAward = checkinRecordsMap[todayString]

  useEffect(() => {
    if (initialLoaded) return
    if (isLoading) return
    if (!checkinData) return
    setCollapsed(checkedToday)
    setInitialLoaded(true)
  }, [checkinData, checkedToday, initialLoaded, isLoading])

  const shouldTriggerTurnstile = useCallback(
    (message?: string) => {
      if (!turnstileEnabled) return false
      if (typeof message !== 'string') return true
      return message.includes('Turnstile')
    },
    [turnstileEnabled]
  )

  const doCheckin = useCallback(
    async (token?: string) => {
      setCheckinLoading(true)
      try {
        const res = await performCheckin(token)
        if (res.success && res.data) {
          const successMessage = `${t('Check-in successful! Received')} ${formatQuotaWithCurrency(res.data.quota_awarded)}`
          const lotteryChances = res.data.lottery_chances_awarded ?? 0
          if (lotteryChances > 0) {
            toast.success(
              `${successMessage} · ${t('Monthly check-in reward: {{count}} lottery chances', { count: lotteryChances })}`
            )
          } else {
            toast.success(successMessage)
          }
          refetch()
          setTurnstileModalVisible(false)
        } else {
          if (!token && shouldTriggerTurnstile(res.message)) {
            if (!turnstileSiteKey) {
              toast.error(t('Turnstile is enabled but site key is empty.'))
              return
            }
            setTurnstileModalVisible(true)
            return
          }
          if (token && shouldTriggerTurnstile(res.message)) {
            setCaptchaWidgetKey((v) => v + 1)
          }
          handleServerError(res, t('Check-in failed'))
        }
      } catch (error) {
        handleServerError(error, t('Check-in failed'))
      } finally {
        if (aliyunCaptcha) setCaptchaWidgetKey((v) => v + 1)
        setCheckinLoading(false)
      }
    },
    [aliyunCaptcha, refetch, shouldTriggerTurnstile, t, turnstileSiteKey]
  )

  const previousMonth = dayjs(currentMonth).subtract(1, 'month').toDate()
  const nextMonth = dayjs(currentMonth).add(1, 'month').toDate()
  const monthLabel = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'long',
  })
  const dateLabel = new Intl.DateTimeFormat(locale, { dateStyle: 'long' })
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  const firstSunday = dayjs(currentMonth).subtract(currentMonth.getDay(), 'day')
  const weeks = Math.ceil(
    (currentMonth.getDay() + dayjs(currentMonth).daysInMonth()) / 7
  )
  const calendarDays = Array.from({ length: weeks * 7 }, (_, i) =>
    firstSunday.add(i, 'day')
  )

  if (!checkinEnabled) {
    return null
  }

  if (isLoading && !initialLoaded) {
    return (
      <Card data-card-hover='false' className='gap-3 p-4'>
        <div className='flex items-center justify-between gap-3'>
          <Skeleton className='h-9 w-1/2' />
          <Skeleton className='h-9 w-1/4' />
        </div>
        <Skeleton className='h-4 w-full' />
        <Skeleton className='h-4 w-2/3' />
      </Card>
    )
  }

  const stats = [
    {
      label: t('Total check-ins'),
      value: formatNumber(checkinData?.stats?.total_checkins ?? 0, locale),
    },
    {
      label: t('This month'),
      value: formatQuotaWithCurrency(monthlyQuota, { digitsLarge: 0 }),
    },
    {
      label: t('Total earned'),
      value: formatQuotaWithCurrency(checkinData?.stats?.total_quota ?? 0, {
        digitsLarge: 0,
      }),
    },
  ]

  const checkinButton = aliyunCaptcha ? (
    <AliyunCaptchaButton
      key={captchaWidgetKey}
      config={aliyunCaptcha}
      disabled={checkinLoading || isPlaceholderData}
      label={t('Check in now')}
      onVerify={doCheckin}
    />
  ) : (
    <Button
      size='lg'
      className='h-auto min-h-9 max-w-full px-4 py-1.5 whitespace-normal'
      onClick={() => doCheckin()}
      disabled={checkinLoading || isPlaceholderData}
    >
      {checkinLoading ? t('Loading...') : t('Check in now')}
    </Button>
  )

  return (
    <TooltipProvider delay={100}>
      <Dialog
        open={turnstileModalVisible}
        onOpenChange={(open) => {
          setTurnstileModalVisible(open)
          if (!open) {
            setCaptchaWidgetKey((v) => v + 1)
          }
        }}
        title={t('Security Check')}
        contentClassName='sm:max-w-md'
        contentHeight='auto'
        bodyClassName='space-y-4'
      >
        <div className='text-muted-foreground text-sm'>
          {t('Please complete the security check to continue.')}
        </div>
        <div className='flex justify-center py-4'>
          <Turnstile
            key={captchaWidgetKey}
            siteKey={turnstileSiteKey}
            onVerify={(token) => {
              doCheckin(token)
            }}
            onExpire={() => {
              setCaptchaWidgetKey((v) => v + 1)
            }}
          />
        </div>
      </Dialog>

      <Card data-card-hover='false' className='@container gap-0 py-0'>
        <Collapsible
          open={!collapsed}
          onOpenChange={(open) => setCollapsed(!open)}
        >
          <CardHeader className='gap-2.5 p-4 @sm:p-5'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h3 className='min-w-0'>
                <CollapsibleTrigger className='group focus-visible:ring-ring flex max-w-full items-center gap-2 rounded-lg text-start text-base font-semibold wrap-anywhere outline-none focus-visible:ring-2'>
                  <IconBadge tone='primary' size='title'>
                    <CalendarDays />
                  </IconBadge>
                  {t('Daily Check-in')}
                  <ChevronDown
                    aria-hidden
                    className='text-muted-foreground size-4 shrink-0 group-aria-expanded:rotate-180 motion-safe:transition-transform'
                  />
                </CollapsibleTrigger>
              </h3>
              {checkedToday ? (
                <div className='flex min-w-0 flex-wrap items-center gap-2'>
                  <Badge
                    variant='secondary'
                    className='bg-success/10 h-auto max-w-full py-1 whitespace-normal'
                  >
                    <CircleCheck aria-hidden />
                    {t('Checked in')}
                  </Badge>
                  {todayAward !== undefined && (
                    <span className='text-sm font-semibold wrap-anywhere tabular-nums'>
                      <span className='sr-only'>{t('Today')} </span>+
                      {formatQuotaWithCurrency(todayAward)}
                    </span>
                  )}
                </div>
              ) : (
                checkinButton
              )}
            </div>
            {(!collapsed || !checkedToday) && (
              <CardDescription className='text-[13px] leading-relaxed text-balance wrap-anywhere'>
                {t(
                  'Daily check-ins earn random quota rewards. A full calendar month also earns 10 lottery chances.'
                )}
              </CardDescription>
            )}
          </CardHeader>
          <CollapsibleContent>
            <CardContent className='pb-4 @sm:px-5'>
              <dl className='bg-muted/50 grid grid-cols-3 divide-x rounded-lg py-3 text-center'>
                {stats.map((stat) => (
                  <div
                    key={stat.label}
                    className='flex min-w-0 flex-col gap-1 px-1.5 wrap-anywhere'
                  >
                    <dt className='text-muted-foreground text-xs'>
                      {stat.label}
                    </dt>
                    <dd className='mt-auto text-base font-semibold tabular-nums @xs:text-lg'>
                      {isPlaceholderData ? (
                        <Skeleton className='mx-auto h-6 w-2/3' />
                      ) : (
                        stat.value
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className='mx-auto mt-4 max-w-md'>
                <div className='flex items-center justify-between gap-2'>
                  <Button
                    variant='ghost'
                    size='icon'
                    aria-label={monthLabel.format(previousMonth)}
                    onClick={() => setCurrentMonth(previousMonth)}
                  >
                    <ChevronLeft aria-hidden />
                  </Button>
                  <h4
                    aria-live='polite'
                    className='text-center text-sm font-semibold'
                  >
                    {monthLabel.format(currentMonth)}
                  </h4>
                  <Button
                    variant='ghost'
                    size='icon'
                    aria-label={monthLabel.format(nextMonth)}
                    onClick={() => setCurrentMonth(nextMonth)}
                  >
                    <ChevronRight aria-hidden />
                  </Button>
                </div>
                <div
                  aria-busy={isPlaceholderData}
                  className='mt-2 grid grid-cols-7 justify-items-center gap-x-1 gap-y-1.5'
                >
                  {calendarDays.slice(0, 7).map((date) => (
                    <span
                      key={date.day()}
                      className='text-muted-foreground pb-1 text-xs font-medium'
                    >
                      {weekday.format(date.toDate())}
                    </span>
                  ))}
                  {calendarDays.map((date) => {
                    const dateStr = date.format('YYYY-MM-DD')
                    const outside = date.month() !== currentMonth.getMonth()
                    const isToday = !outside && dateStr === todayString
                    const award = checkinRecordsMap[dateStr]
                    const checked = !outside && award !== undefined
                    const cellClass = cn(
                      'relative flex aspect-square w-full max-w-10 items-center justify-center rounded-lg text-sm tabular-nums',
                      outside && 'text-muted-foreground/45',
                      isToday &&
                        'bg-primary text-primary-foreground font-semibold',
                      checked &&
                        !isToday &&
                        'bg-success/10 hover:bg-success/20 font-medium'
                    )
                    if (!checked) {
                      return (
                        <time
                          key={dateStr}
                          dateTime={dateStr}
                          aria-hidden={outside}
                          aria-current={isToday ? 'date' : undefined}
                          className={cellClass}
                        >
                          {date.date()}
                        </time>
                      )
                    }
                    const reward = `+${formatQuotaWithCurrency(award)}`
                    return (
                      <Tooltip key={dateStr}>
                        <TooltipTrigger
                          render={
                            <Button
                              variant={isToday ? 'default' : 'ghost'}
                              aria-current={isToday ? 'date' : undefined}
                              aria-label={`${dateLabel.format(date.toDate())} · ${t('Checked in')} · ${reward}`}
                              className={cn(
                                cellClass,
                                'h-auto flex-col gap-0 border-0 p-0 leading-none'
                              )}
                            />
                          }
                        >
                          {date.date()}
                          <Check
                            aria-hidden
                            strokeWidth={3}
                            className={cn(
                              'size-2.5',
                              !isToday && 'text-success'
                            )}
                          />
                        </TooltipTrigger>
                        <TooltipContent>
                          {t('Checked in')} · {reward}
                        </TooltipContent>
                      </Tooltip>
                    )
                  })}
                </div>
              </div>
            </CardContent>
            <CardFooter className='flex-col items-start gap-1.5 px-4 py-3 text-xs leading-relaxed @sm:px-5'>
              <p className='flex items-start gap-1.5 font-medium'>
                <Info aria-hidden className='mt-0.5 size-3.5 shrink-0' />
                {t('You can only check in once per day')}
              </p>
              <ul className='text-muted-foreground flex list-disc flex-col gap-0.5 ps-5'>
                <li>{t('Check in daily to receive random quota rewards')}</li>
                <li>{t('Rewards will be added directly to your balance')}</li>
                <li>{t('Do not repeat check-in; only once per day')}</li>
              </ul>
            </CardFooter>
          </CollapsibleContent>
        </Collapsible>
      </Card>
    </TooltipProvider>
  )
}
