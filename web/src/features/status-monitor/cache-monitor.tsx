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
import { Activity, DatabaseZap, Timer, type LucideIcon } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

import { CacheGroupStats } from './cache-group-stats'
import { formatMonitorPercent, formatMonitorLatency } from './monitor-health'
import type {
  CacheMetricGroup,
  CacheMetricsResponse,
  MonitorHealth,
} from './types'

function MonitorMetric(props: {
  label: string
  value: string
  description: string
  icon: LucideIcon
  iconTone: IconBadgeTone
  status?: MonitorHealth['overall']
}) {
  const { t } = useTranslation()
  const status = props.status ?? 'unknown'
  const Icon = props.icon
  const tone: IconBadgeTone = {
    healthy: 'success' as const,
    warning: 'warning' as const,
    critical: 'destructive' as const,
    unknown: 'neutral' as const,
  }[status]
  const badgeVariant: StatusVariant = tone === 'destructive' ? 'danger' : tone
  const statusLabel = {
    healthy: t('Healthy'),
    warning: t('Warning'),
    critical: t('Critical'),
    unknown: t('No data or insufficient samples'),
  }[status]
  return (
    <article
      aria-label={props.label}
      className='flex min-w-0 items-center gap-3 px-2 @min-[36rem]/summary:px-4 @min-[60rem]/summary:px-6'
    >
      <IconBadge
        tone={props.iconTone}
        size='lg'
        className='hidden @min-[48rem]/summary:flex'
      >
        <Icon />
      </IconBadge>
      <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
        <div className='flex min-h-8 items-center gap-1.5 text-[11px] leading-4 font-medium @min-[36rem]/summary:min-h-5 @min-[36rem]/summary:text-sm @min-[60rem]/summary:justify-between'>
          <span
            role='img'
            aria-label={statusLabel}
            className={cn(
              'size-1.5 shrink-0 rounded-full @min-[36rem]/summary:hidden',
              status === 'healthy' && 'bg-success',
              status === 'warning' && 'bg-warning',
              status === 'critical' && 'bg-destructive',
              status === 'unknown' && 'bg-muted-foreground/40'
            )}
          />
          <span className='min-w-0 wrap-anywhere'>{props.label}</span>
          <span className='text-muted-foreground sr-only text-right text-xs font-normal @min-[60rem]/summary:not-sr-only'>
            {props.description}
          </span>
        </div>
        <div className='flex items-center justify-between gap-2'>
          <p
            className={cn(
              'min-w-0 text-lg leading-6 font-semibold tabular-nums wrap-anywhere @min-[36rem]/summary:text-2xl @min-[36rem]/summary:leading-7',
              status === 'unknown' && 'text-muted-foreground'
            )}
          >
            {props.value}
          </p>
          <StatusBadge
            label={statusLabel}
            variant={badgeVariant}
            type='text'
            copyable={false}
            showDot
            className='text-muted-foreground hidden text-xs @min-[36rem]/summary:inline-flex'
          />
        </div>
      </div>
    </article>
  )
}

export function CacheMonitor(props: {
  response: CacheMetricsResponse | null
  loading: boolean
  failed: boolean
  onRefresh: () => void
}) {
  const { t } = useTranslation()
  const groups = useMemo(() => {
    const groupMap = new Map(
      (props.response?.data.groups ?? []).map((group) => [group.group, group])
    )
    return (props.response?.data.display_groups ?? []).map(
      (name): CacheMetricGroup =>
        groupMap.get(name) ?? {
          group: name,
          cached_tokens: 0,
          cache_hit_rate: 0,
          avg_tps: 0,
          has_data: false,
          series: [],
        }
    )
  }, [props.response])
  const summary = props.response?.data.summary
  const errorRate = summary?.health.error_rate_percent
  if (props.loading) {
    return (
      <section
        className='flex h-full min-h-0 flex-col gap-3 overflow-hidden'
        aria-busy='true'
      >
        <Skeleton className='h-20 shrink-0 rounded-lg sm:h-22' />
        <Skeleton className='min-h-0 flex-1 rounded-lg' />
      </section>
    )
  }
  if (props.failed && props.response == null) {
    return (
      <ErrorState
        title={t('Cache monitoring unavailable')}
        onRetry={props.onRefresh}
      />
    )
  }
  if (groups.length === 0) return <EmptyState title={t('No data')} />
  return (
    <section className='flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-hidden [@media(max-height:700px)]:overflow-y-auto'>
      {props.failed ? (
        <Alert className='shrink-0' variant='destructive'>
          <AlertDescription>
            {t('Refresh failed. Showing the last available data.')}
          </AlertDescription>
        </Alert>
      ) : null}
      <div className='bg-muted/40 @container/summary grid shrink-0 grid-cols-3 divide-x rounded-lg border py-3 sm:py-4'>
        <MonitorMetric
          icon={Activity}
          iconTone='primary'
          label={t('Success rate')}
          value={formatMonitorPercent(
            errorRate == null ? null : 100 - errorRate
          )}
          description={`${t('Error rate')} ${formatMonitorPercent(errorRate)}`}
          status={summary?.health.error_rate}
        />
        <MonitorMetric
          icon={Timer}
          iconTone='chart-4'
          label={t('Average TTFT')}
          value={formatMonitorLatency(summary?.health.avg_ttft_ms)}
          description={t('Time to first token')}
          status={summary?.health.ttft}
        />
        <MonitorMetric
          icon={DatabaseZap}
          iconTone='chart-2'
          label={t('Cache rate')}
          value={formatMonitorPercent(
            summary?.has_data ? summary.cache_hit_rate : null
          )}
          description={t('Cache read share')}
          status={summary?.health.cache}
        />
      </div>
      <CacheGroupStats
        groups={groups}
        summarySeries={summary?.series}
        bucketSeconds={props.response?.data.bucket_seconds ?? 3600}
        rangeStart={props.response?.data.start_ts}
        rangeEnd={props.response?.data.end_ts}
      />
    </section>
  )
}
