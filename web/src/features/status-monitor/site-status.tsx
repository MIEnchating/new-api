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
import {
  Activity,
  Info,
  Brain,
  Radio,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ArrowRight,
  CircleDashed,
  Wrench,
  Search,
  type LucideIcon,
} from 'lucide-react'
import { lazy, Suspense, memo, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { PublicLayout } from '@/components/layout'
import { LoadingState as PanelLoadingState } from '@/components/loading-state'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { getSiteRequestStatus } from '@/features/dashboard/api'
import type {
  RecentRequestStats,
  UptimeGroupResult,
  UptimeHeartbeat,
  UptimeMonitor,
} from '@/features/dashboard/types'
import { useStatus } from '@/hooks/use-status'
import { parseHeaderNavModulesFromStatus } from '@/lib/nav-modules'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getOfficialProviderStatuses } from './api'
import { MonitorDetailsDrawer } from './monitor-details-drawer'
import { MonitorGroupTab, monitorGroupListClass } from './monitor-group-tab'
import { formatMonitorLatency } from './monitor-health'
import { getOrderedHeartbeats, getMonitorRequestStats } from './monitor-utils'
import { OfficialProviderStatuses } from './official-provider-status'
import { RefreshControl } from './refresh-control'

const IntelligenceMonitor = lazy(() =>
  import('./intelligence-monitor').then((module) => ({
    default: module.IntelligenceMonitor,
  }))
)

type MonitorStatusMeta = {
  label: string
  icon: LucideIcon
  dotClassName: string
  textClassName: string
  variant: StatusVariant
}

const STATUS_META: Record<number, MonitorStatusMeta> = {
  1: {
    label: 'Operational',
    icon: CheckCircle2,
    dotClassName: 'bg-success',
    textClassName: 'text-success',
    variant: 'success',
  },
  0: {
    label: 'Down',
    icon: AlertTriangle,
    dotClassName: 'bg-destructive',
    textClassName: 'text-destructive',
    variant: 'danger',
  },
  2: {
    label: 'Degraded performance',
    icon: CircleDashed,
    dotClassName: 'bg-warning',
    textClassName: 'text-warning',
    variant: 'warning',
  },
  3: {
    label: 'Maintenance',
    icon: Wrench,
    dotClassName: 'bg-info',
    textClassName: 'text-info',
    variant: 'info',
  },
}

const UNKNOWN_STATUS_META: MonitorStatusMeta = {
  label: 'Unknown',
  icon: CircleDashed,
  dotClassName: 'bg-muted-foreground/40',
  textClassName: 'text-background/70',
  variant: 'neutral',
}

const ALL_GROUP_KEY = 'all'

function getStatusMeta(status: number) {
  return STATUS_META[status] ?? UNKNOWN_STATUS_META
}

function formatPing(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value)} ms`
}

function formatUptime(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${(Math.max(0, Math.min(1, value)) * 100).toFixed(2)}%`
}

function formatOptionalUptime(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return formatUptime(value)
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(undefined, { hourCycle: 'h23' })
}

function formatTimelineBoundary(value: string | null | undefined) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
}

function getRelativeTime(
  value: string | null | undefined,
  t: (key: string, options?: Record<string, unknown>) => string
) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return formatDateTime(value)
  const diffMs = Date.now() - date.getTime()
  if (diffMs < 60_000) return t('Just now')

  const minutes = Math.floor(diffMs / 60_000)
  if (minutes < 60) {
    return t('{{count}} minutes ago', { count: minutes })
  }

  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return t('{{count}} hours ago', { count: hours })
  }

  const days = Math.floor(hours / 24)
  return t('{{count}} days ago', { count: days })
}

function getSourceKey(group: UptimeGroupResult, index: number) {
  return group.categoryName || `uptime-kuma-${index}`
}

function getUptimeGroupKey(group: string | undefined) {
  const name = group?.trim()
  return name ? `uptime-group:${name}` : 'uptime-group:__ungrouped__'
}

function MonitorStatusBadge(props: { status: number }) {
  const { t } = useTranslation()
  const meta = getStatusMeta(props.status)
  const Icon = meta.icon

  return (
    <StatusBadge
      variant={meta.variant}
      type='text'
      className={cn('h-auto gap-1.5 rounded-md px-2 py-1 text-xs', {
        'bg-success/10': meta.variant === 'success',
        'bg-destructive/10': meta.variant === 'danger',
        'bg-warning/10': meta.variant === 'warning',
        'bg-info/10': meta.variant === 'info',
        'bg-muted': meta.variant === 'neutral',
      })}
      copyable={false}
    >
      <Icon data-icon='inline-start' />
      {t(meta.label)}
    </StatusBadge>
  )
}

const HeartbeatTimeline = memo(function HeartbeatTimeline(props: {
  heartbeats?: UptimeHeartbeat[]
}) {
  const { t } = useTranslation()
  const heartbeats = useMemo(
    () => getOrderedHeartbeats(props.heartbeats).slice(-48),
    [props.heartbeats]
  )

  if (heartbeats.length === 0) {
    return (
      <div className='bg-muted/30 text-muted-foreground flex h-12 items-center justify-center rounded-md border border-dashed text-xs'>
        {t('No requests recorded in the past hour.')}
      </div>
    )
  }

  return (
    <>
      <TooltipProvider delay={0}>
        <div
          className='grid h-6 min-w-0 grid-cols-48 gap-0.5'
          dir='ltr'
          aria-label={t('Request history')}
        >
          {Array.from({ length: 48 - heartbeats.length }, (_, index) => (
            <span
              key={`empty-${index}`}
              aria-hidden='true'
              className='bg-success/25 block h-6 min-w-0 rounded-xs'
            />
          ))}
          {heartbeats.map((heartbeat, index) => {
            const meta = getStatusMeta(heartbeat.status)
            const hasPing =
              typeof heartbeat.ping === 'number' &&
              Number.isFinite(heartbeat.ping)
            let detail: string | null = null
            if (heartbeat.msg) {
              detail = heartbeat.msg
            } else if (hasPing) {
              detail = `${t('Latency')}: ${formatPing(heartbeat.ping)}`
            }
            const label = [
              `${t('Status')}: ${t(meta.label)}`,
              formatDateTime(heartbeat.time),
              detail,
            ]
              .filter(Boolean)
              .join(' · ')

            return (
              <Tooltip key={`${heartbeat.time ?? 'request'}-${index}`}>
                <TooltipTrigger
                  render={
                    <span
                      aria-label={label}
                      tabIndex={0}
                      className={cn(
                        'block h-7 min-w-0 cursor-default rounded-sm transition-opacity hover:opacity-75 focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
                        meta.dotClassName
                      )}
                    />
                  }
                />
                <TooltipContent
                  side='top'
                  sideOffset={6}
                  className='max-w-72 min-w-48 flex-col items-stretch gap-0 px-3 py-2.5'
                >
                  <span
                    className={cn(
                      'text-center text-sm font-semibold',
                      meta.textClassName
                    )}
                  >
                    {t(meta.label)}
                  </span>
                  <span className='mt-1 text-center text-xs tabular-nums opacity-75'>
                    {formatDateTime(heartbeat.time)}
                  </span>
                  {detail ? (
                    <span className='border-background/15 mt-2 border-t pt-2 text-xs leading-relaxed break-words'>
                      {detail}
                    </span>
                  ) : null}
                </TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      </TooltipProvider>
      <div className='text-muted-foreground mt-2 flex items-start justify-between gap-3 text-[11px] tabular-nums'>
        <span className='min-w-0'>
          <span className='block'>{t('Earlier requests')}</span>
          {heartbeats.length === 48 ? (
            <span className='mt-0.5 block truncate'>
              {formatTimelineBoundary(heartbeats[0]?.time)}
            </span>
          ) : null}
        </span>
        <span className='min-w-0 text-right'>
          <span className='flex items-center justify-end gap-1'>
            <ArrowRight aria-hidden='true' className='size-3' />
            {t('Latest request')}
          </span>
          <span className='mt-0.5 block truncate'>
            {formatTimelineBoundary(heartbeats.at(-1)?.time)}
          </span>
        </span>
      </div>
    </>
  )
})

function MetricItem(props: {
  label: string
  value: string
  valueClassName?: string
}) {
  return (
    <div className='flex min-w-0 flex-col justify-end gap-1'>
      <div className='text-muted-foreground text-xs leading-4 text-balance [overflow-wrap:anywhere]'>
        {props.label}
      </div>
      <div
        className={cn(
          'font-semibold tabular-nums [overflow-wrap:anywhere]',
          props.valueClassName,
          props.value === '--' && 'text-muted-foreground'
        )}
      >
        {props.value}
      </div>
    </div>
  )
}

const MonitorRow = memo(function MonitorRow(props: {
  monitor: UptimeMonitor
  requestStats: RecentRequestStats | null
  monitorKey: string
  onSelect: (key: string) => void
}) {
  const { t } = useTranslation()
  const meta = getStatusMeta(props.monitor.status)
  const hour = props.requestStats?.['1h']
  const metrics = [
    {
      averageLabel: t('5-minute average TTFT'),
      average: props.requestStats?.['5m']?.avg_ttft_ms,
      percentileLabel: t('User TTFT P50'),
      percentile: hour?.ttft_p50_ms,
      successLabel: t('5-minute success rate'),
      success: props.monitor.uptime5m,
    },
    {
      averageLabel: t('30-minute average TTFT'),
      average: props.requestStats?.['30m']?.avg_ttft_ms,
      percentileLabel: t('User TTFT P90'),
      percentile: hour?.ttft_p90_ms,
      successLabel: t('30-minute success rate'),
      success: props.monitor.uptime30m,
    },
    {
      averageLabel: t('1-hour average TTFT'),
      average: hour?.avg_ttft_ms,
      percentileLabel: t('User TTFT P95'),
      percentile: hour?.ttft_p95_ms,
      successLabel: t('1-hour success rate'),
      success: props.monitor.uptime1h,
    },
  ]

  return (
    <article className='bg-card hover:border-primary/40 @container min-w-0 overflow-hidden rounded-xl border shadow-xs transition-colors duration-200'>
      <Button
        variant='ghost'
        type='button'
        data-press-animation='none'
        onClick={() => props.onSelect(props.monitorKey)}
        className='block h-auto w-full min-w-0 rounded-none px-4 py-4 text-left whitespace-normal focus-visible:ring-inset sm:px-5'
      >
        <div className='flex min-w-0 items-start justify-between gap-3'>
          <div className='flex min-w-0 flex-1 items-center gap-3'>
            <span
              className={cn(
                'size-2.5 shrink-0 rounded-full',
                meta.dotClassName
              )}
              aria-hidden='true'
            />
            <div className='min-w-0'>
              <h2 className='text-base leading-5 font-semibold [overflow-wrap:anywhere]'>
                {props.monitor.name || t('Unnamed monitor')}
              </h2>
              {props.monitor.group &&
              props.monitor.group !== props.monitor.name ? (
                <span className='bg-muted text-muted-foreground mt-1 inline-flex max-w-full rounded px-1.5 py-0.5 text-xs'>
                  <span className='truncate'>
                    {t('Group')}: {props.monitor.group}
                  </span>
                </span>
              ) : null}
            </div>
          </div>
          <div className='flex shrink-0 items-center gap-1'>
            <MonitorStatusBadge status={props.monitor.status} />
            <ChevronRight
              aria-hidden='true'
              className='text-muted-foreground size-3.5'
            />
          </div>
        </div>

        <div className='border-border/70 mt-3 grid min-w-0 gap-3 border-y py-3 text-center text-sm @min-[20rem]:text-base @min-[24rem]:text-lg'>
          {metrics.map((row) => (
            <div key={row.percentileLabel} className='grid grid-cols-3 gap-1'>
              <MetricItem
                label={row.averageLabel}
                value={formatMonitorLatency(row.average, 3)}
                valueClassName='text-primary'
              />
              <MetricItem
                label={row.percentileLabel}
                value={formatMonitorLatency(row.percentile, 3)}
                valueClassName='text-foreground'
              />
              <MetricItem
                label={row.successLabel}
                value={formatOptionalUptime(row.success)}
                valueClassName={
                  row.success === 0
                    ? 'text-destructive'
                    : row.success === 1
                      ? 'text-success'
                      : 'text-foreground'
                }
              />
            </div>
          ))}
        </div>
        <div className='mt-3 grid min-w-0 grid-cols-2 gap-3 text-sm [&>div:last-child]:text-right'>
          <MetricItem
            label={t('5-minute average latency')}
            value={formatPing(props.monitor.ping)}
          />
          <MetricItem
            label={t('Last request')}
            value={getRelativeTime(props.monitor.lastChecked, t)}
          />
        </div>
      </Button>

      <div className='border-border/60 bg-muted/25 border-t p-4 sm:px-5'>
        <HeartbeatTimeline heartbeats={props.monitor.heartbeats} />
      </div>
    </article>
  )
})

function LoadingState() {
  return (
    <div
      data-slot='site-status-skeleton'
      aria-hidden='true'
      className='flex h-full min-h-0 flex-col gap-6 overflow-clip'
    >
      <div className='flex min-h-0 flex-1 flex-col gap-5 overflow-clip'>
        <div className='shrink-0 border-b p-1 pb-3'>
          <Skeleton className='h-9 w-72 max-w-full rounded-lg' />
        </div>
        <div className='grid min-h-0 gap-5 overflow-clip md:grid-cols-2 xl:grid-cols-3'>
          {['first', 'second', 'third', 'fourth', 'fifth', 'sixth'].map(
            (key) => (
              <div
                key={key}
                className='space-y-5 rounded-2xl border p-4 sm:p-6'
              >
                <Skeleton className='h-5 w-36 max-w-full' />
                <Skeleton className='h-4 w-20' />
                <div className='grid grid-cols-2 gap-5 sm:grid-cols-3'>
                  {['30m', '1h', '24h', '7d', 'latency', 'checked'].map(
                    (metric) => (
                      <div key={metric} className='space-y-2'>
                        <Skeleton className='h-3 w-full' />
                        <Skeleton className='h-4 w-16 max-w-full' />
                      </div>
                    )
                  )}
                </div>
                <Skeleton className='h-12 w-full' />
              </div>
            )
          )}
        </div>
      </div>
    </div>
  )
}

export function SiteStatus() {
  const { t } = useTranslation()
  const { status } = useStatus()
  const access = parseHeaderNavModulesFromStatus(status).siteStatus
  const visibleTabs = [
    {
      value: 'intelligence',
      enabled: access.tabs.intelligence,
      label: t('Intelligence testing'),
      icon: Brain,
    },
    {
      value: 'site-status',
      enabled: access.tabs.uptime,
      label: t('Site status'),
      icon: Activity,
    },
    {
      value: 'official-status',
      enabled: access.tabs.official,
      label: t('Official status'),
      icon: Radio,
    },
  ].filter((tab) => access.enabled && tab.enabled)
  const [preferredTab, setActiveTab] = useState('intelligence')
  const [intelligenceRefreshContainer, setIntelligenceRefreshContainer] =
    useState<HTMLDivElement | null>(null)
  const activeTab =
    visibleTabs.find((tab) => tab.value === preferredTab)?.value ??
    visibleTabs[0]?.value

  const officialQuery = useQuery({
    queryKey: ['official-provider-status'],
    queryFn: async () =>
      requireServerSuccess(await getOfficialProviderStatuses()),
    enabled:
      access.enabled && access.tabs.official && activeTab === 'official-status',
    staleTime: 60_000,
    retry: false,
    meta: { errorToast: false },
  })
  const { refetch: refetchOfficialStatus } = officialQuery
  const uptimeQuery = useQuery({
    queryKey: ['site-request-status'],
    enabled: access.enabled && access.tabs.uptime,
    queryFn: async () => requireServerSuccess(await getSiteRequestStatus()),
    staleTime: 15_000,
    retry: false,
    meta: { errorToast: false },
  })
  const { refetch: refetchUptime } = uptimeQuery
  const groups = useMemo(() => uptimeQuery.data?.data ?? [], [uptimeQuery.data])
  const requestStats = uptimeQuery.data?.request_stats ?? null
  const loading = uptimeQuery.isPending
  const failed = uptimeQuery.isError
  const degraded = uptimeQuery.data?.degraded ?? false
  const [search, setSearch] = useState('')
  const [activeGroupKey, setActiveGroupKey] = useState(ALL_GROUP_KEY)
  const [selectedMonitorKey, setSelectedMonitorKey] = useState<string | null>(
    null
  )

  const monitors = useMemo(
    () => groups.flatMap((group) => group.monitors ?? []),
    [groups]
  )
  const monitorItems = useMemo(
    () =>
      groups.flatMap((group, sourceIndex) => {
        const sourceKey = getSourceKey(group, sourceIndex)
        return (group.monitors ?? []).map((monitor, index) => ({
          key: JSON.stringify([
            sourceKey,
            monitor.id ?? [monitor.group, monitor.name, index],
          ]),
          groupKey: getUptimeGroupKey(monitor.group),
          groupLabel: monitor.group?.trim() || t('Ungrouped'),
          monitor,
        }))
      }),
    [groups, t]
  )
  const groupOptions = useMemo(() => {
    const optionMap = new Map<
      string,
      {
        key: string
        label: string
        monitorItems: typeof monitorItems
      }
    >()

    for (const item of monitorItems) {
      const label = item.groupLabel
      const option = optionMap.get(item.groupKey)

      if (option) {
        option.monitorItems.push(item)
      } else {
        optionMap.set(item.groupKey, {
          key: item.groupKey,
          label,
          monitorItems: [item],
        })
      }
    }

    return [...optionMap.values()]
  }, [monitorItems])
  const groupOptionMap = useMemo(
    () => new Map(groupOptions.map((group) => [group.key, group])),
    [groupOptions]
  )
  const selectedGroupKey = groupOptionMap.has(activeGroupKey)
    ? activeGroupKey
    : ALL_GROUP_KEY
  const visibleMonitorItems = useMemo(() => {
    const items =
      selectedGroupKey === ALL_GROUP_KEY
        ? monitorItems
        : (groupOptionMap.get(selectedGroupKey)?.monitorItems ?? [])
    const query = search.trim().toLowerCase()
    return items.filter(
      ({ monitor }) =>
        !query ||
        `${monitor.name} ${monitor.group ?? ''}`.toLowerCase().includes(query)
    )
  }, [selectedGroupKey, groupOptionMap, monitorItems, search])
  const selectedMonitor =
    monitorItems.find((item) => item.key === selectedMonitorKey)?.monitor ??
    null

  const handleManualRefresh = useCallback(() => {
    if (activeTab === 'official-status') void refetchOfficialStatus()
    else if (activeTab === 'site-status') void refetchUptime()
  }, [activeTab, refetchUptime, refetchOfficialStatus])

  const handleMonitorSelect = useCallback((key: string) => {
    setSelectedMonitorKey(key)
  }, [])

  if (selectedMonitorKey !== null && selectedMonitor === null) {
    setSelectedMonitorKey(null)
  }

  let content = null
  if (loading) {
    content = <LoadingState />
  } else if ((failed || degraded) && monitors.length === 0) {
    content = (
      <ErrorState
        title={t('Failed to load status monitoring data')}
        onRetry={handleManualRefresh}
      />
    )
  } else if (!groups.length || monitors.length === 0) {
    content = (
      <EmptyState
        bordered
        icon={Activity}
        className='bg-card [&_[data-slot=empty-icon]]:bg-primary/10 [&_[data-slot=empty-icon]]:text-primary'
        title={t('No requests recorded in the past hour.')}
      />
    )
  } else {
    content = (
      <Tabs
        className='min-h-0 min-w-0 flex-1 gap-3 overflow-hidden'
        value={selectedGroupKey}
        onValueChange={(value) => {
          setActiveGroupKey(value || ALL_GROUP_KEY)
        }}
      >
        <div className='flex min-w-0 shrink-0 flex-col gap-2 md:flex-row md:items-center'>
          <TabsList className={monitorGroupListClass}>
            {[
              { key: ALL_GROUP_KEY, label: t('All'), monitorItems },
              ...groupOptions,
            ].map((group) => (
              <MonitorGroupTab
                key={group.key}
                value={group.key}
                label={group.label}
                count={String(group.monitorItems.length)}
                accessibleLabel={`${group.label} ${group.monitorItems.length}`}
              />
            ))}
          </TabsList>
          <InputGroup className='bg-card h-9 w-full shrink-0 md:max-w-64'>
            <InputGroupAddon>
              <Search aria-hidden='true' />
            </InputGroupAddon>
            <InputGroupInput
              type='search'
              aria-label={t('Search monitors')}
              placeholder={t('Search monitors')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </InputGroup>
        </div>
        <TabsContent
          key={selectedGroupKey}
          value={selectedGroupKey}
          className='min-h-0 min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain pb-2'
        >
          {visibleMonitorItems.length > 0 ? (
            <div className='grid min-w-0 items-start gap-4 md:grid-cols-2 xl:grid-cols-3'>
              {visibleMonitorItems.map((item) => (
                <MonitorRow
                  key={item.key}
                  monitor={item.monitor}
                  requestStats={getMonitorRequestStats(
                    requestStats,
                    item.monitor.name,
                    item.monitor.group
                  )}
                  monitorKey={item.key}
                  onSelect={handleMonitorSelect}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              title={
                search
                  ? t('No matching results')
                  : t('No uptime data available')
              }
              bordered
            />
          )}
        </TabsContent>
      </Tabs>
    )
  }

  if (!access.enabled) {
    return (
      <PublicLayout>
        <EmptyState title={t('The site status page is unavailable.')} />
      </PublicLayout>
    )
  }

  let refreshLoading = loading
  let refreshInProgress = uptimeQuery.isFetching && !loading
  let refreshedAt = uptimeQuery.dataUpdatedAt
    ? new Date(uptimeQuery.dataUpdatedAt)
    : null
  if (activeTab === 'official-status') {
    refreshLoading = officialQuery.isPending
    refreshInProgress = officialQuery.isFetching && !officialQuery.isPending
    refreshedAt = officialQuery.dataUpdatedAt
      ? new Date(officialQuery.dataUpdatedAt)
      : null
  }

  return (
    <>
      <PublicLayout showMainContainer={false}>
        <div className='fixed inset-0 overflow-hidden pt-16'>
          <main
            aria-label={t('Site status')}
            aria-busy={activeTab !== 'intelligence' && refreshLoading}
            className='bg-muted/25 h-full min-h-0 overflow-hidden'
          >
            <Tabs
              value={activeTab}
              onValueChange={(value) => {
                if (value) setActiveTab(value)
              }}
              className='mx-auto flex h-full min-h-0 w-full max-w-[1504px] flex-col gap-3 px-4 py-4 sm:px-6 sm:py-5 lg:px-8'
            >
              <div className='flex shrink-0 flex-col justify-between gap-2 border-b pb-4 sm:flex-row sm:items-center'>
                <TabsList className='bg-muted/80 w-full min-w-0 justify-start gap-1 overflow-x-auto p-1 group-data-horizontal/tabs:h-auto sm:w-fit'>
                  {visibleTabs.map((tab) => (
                    <TabsTrigger
                      key={tab.value}
                      value={tab.value}
                      className='data-active:bg-primary data-active:text-primary-foreground dark:data-active:bg-primary dark:data-active:text-primary-foreground h-9 shrink-0 gap-1 px-2 text-xs sm:gap-2 sm:px-4 sm:text-sm'
                    >
                      <tab.icon className='size-4' />
                      {tab.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
                {activeTab === 'intelligence' && (
                  <div
                    ref={setIntelligenceRefreshContainer}
                    className='min-w-0 shrink-0'
                  />
                )}
                {activeTab && activeTab !== 'intelligence' && (
                  <RefreshControl
                    key={activeTab}
                    loading={refreshLoading}
                    refreshing={refreshInProgress}
                    lastUpdated={refreshedAt}
                    onRefresh={handleManualRefresh}
                  />
                )}
              </div>
              {access.enabled && access.tabs.uptime && (
                <TabsContent
                  value='site-status'
                  className='flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden'
                >
                  <p className='text-muted-foreground flex shrink-0 items-start gap-2 text-xs leading-5'>
                    <Info
                      aria-hidden
                      className='text-primary mt-0.5 size-4 shrink-0'
                    />
                    <span>
                      {t(
                        'Based on up to 5,000 recent request logs from the past hour. Model tests are excluded. Status uses the last 5 minutes; no recent requests means unknown.'
                      )}{' '}
                      {t(
                        'TTFT percentiles use successful streaming requests from the past hour.'
                      )}
                    </span>
                  </p>
                  {!loading && monitors.length > 0 && (failed || degraded) ? (
                    <Alert className='shrink-0' variant='destructive'>
                      <AlertTriangle aria-hidden='true' />
                      <AlertDescription>
                        {failed
                          ? t(
                              'Refresh failed. Showing the last available data.'
                            )
                          : t('Some monitors could not be loaded.')}
                      </AlertDescription>
                    </Alert>
                  ) : null}
                  {loading || monitors.length === 0 ? (
                    <div
                      className={cn(
                        'min-h-0 flex-1',
                        loading ? 'overflow-clip' : 'overflow-y-auto'
                      )}
                    >
                      {content}
                    </div>
                  ) : (
                    content
                  )}
                </TabsContent>
              )}
              {access.enabled && access.tabs.official && (
                <TabsContent
                  value='official-status'
                  className={cn(
                    'min-h-0 min-w-0 overscroll-contain overflow-x-hidden pb-2',
                    officialQuery.isPending
                      ? 'overflow-clip'
                      : 'overflow-y-auto'
                  )}
                >
                  <OfficialProviderStatuses
                    response={officialQuery.data ?? null}
                    loading={officialQuery.isPending}
                    failed={officialQuery.isError}
                    onRetry={handleManualRefresh}
                    compact
                  />
                </TabsContent>
              )}
              {access.enabled && access.tabs.intelligence && (
                <TabsContent
                  value='intelligence'
                  className='flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
                >
                  <Suspense fallback={<PanelLoadingState />}>
                    <IntelligenceMonitor
                      refreshContainer={intelligenceRefreshContainer}
                    />
                  </Suspense>
                </TabsContent>
              )}
            </Tabs>
          </main>
        </div>
      </PublicLayout>
      <MonitorDetailsDrawer
        open={access.enabled && access.tabs.uptime && selectedMonitor !== null}
        monitor={selectedMonitor}
        requestStats={getMonitorRequestStats(
          requestStats,
          selectedMonitor?.name,
          selectedMonitor?.group
        )}
        onOpenChange={(open) => {
          if (!open) setSelectedMonitorKey(null)
        }}
        requestStatsUnavailable={uptimeQuery.data?.request_stats_unavailable}
      />
    </>
  )
}
