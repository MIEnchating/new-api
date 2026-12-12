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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnFiltersState, PaginationState } from '@tanstack/react-table'
import { BarChart3, ReceiptText } from 'lucide-react'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CompactDateTimeRangePicker } from '@/components/compact-date-time-range-picker'
import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTableFacetedFilter,
  DataTablePage,
  DataTableToolbar,
  useDataTable,
} from '@/components/data-table'
import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { useMediaQuery } from '@/hooks'
import dayjs from '@/lib/dayjs'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { getTopUpStats, refundTopUp } from './api'
import { useTopUpStatsColumns } from './components/topup-stats-columns'
import { TopUpStatsDetailsDialog } from './components/topup-stats-details-dialog'
import { TopUpStatsMobileList } from './components/topup-stats-mobile-list'
import {
  TopUpStatsSummaryDialog,
  TopUpStatsSummaryRail,
} from './components/topup-stats-summary-rail'
import {
  DEFAULT_ORDER_STATUSES,
  getLotteryNetQuota,
  getOrderManagementTotalQuota,
  getOrderManagementTypes,
} from './lib'
import type { TopUpStatsItem } from './types'

type StatsRange = {
  start: Date
  end: Date
}

function getLastSevenDaysRange(): StatsRange {
  const now = dayjs()
  return {
    start: now.subtract(6, 'day').startOf('day').toDate(),
    end: now.endOf('day').toDate(),
  }
}

type AppliedFilters = {
  range: StatsRange
  keyword: string
  userKeyword: string
  types: string[]
  statuses: string[]
  paymentMethods: string[]
  invoiceStatuses: string[]
}

function areStringArraysEqual(left: string[], right: string[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  )
}

function areAppliedFiltersEqual(left: AppliedFilters, right: AppliedFilters) {
  return (
    left.range.start.getTime() === right.range.start.getTime() &&
    left.range.end.getTime() === right.range.end.getTime() &&
    left.keyword === right.keyword &&
    left.userKeyword === right.userKeyword &&
    areStringArraysEqual(left.types, right.types) &&
    areStringArraysEqual(left.statuses, right.statuses) &&
    areStringArraysEqual(left.paymentMethods, right.paymentMethods) &&
    areStringArraysEqual(left.invoiceStatuses, right.invoiceStatuses)
  )
}

const DEFAULT_VISIBLE_ORDER_TYPES = ['online_topup', 'redemption'] as const
function getDefaultColumnFilters(): ColumnFiltersState {
  return [
    { id: 'type', value: [...DEFAULT_VISIBLE_ORDER_TYPES] },
    { id: 'status', value: [...DEFAULT_ORDER_STATUSES] },
  ]
}

const emptyTypeQuotas: Record<TopUpStatsItem['type'], number> = {
  online_topup: 0,
  redemption: 0,
  affiliate_transfer: 0,
  admin_adjustment: 0,
  lottery_reward: 0,
  lottery_reversal: 0,
}

function getTodayRange(): StatsRange {
  const now = dayjs()
  return {
    start: now.startOf('day').toDate(),
    end: now.endOf('day').toDate(),
  }
}

export function TopUpStats() {
  const { t } = useTranslation()
  const isMobile = useMediaQuery('(max-width: 640px)')
  const queryClient = useQueryClient()
  const [range, setRange] = useState<StatsRange>(getTodayRange)
  const [globalFilter, setGlobalFilter] = useState('')
  const [userKeyword, setUserKeyword] = useState('')
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>(
    getDefaultColumnFilters
  )
  const [appliedFilters, setAppliedFilters] = useState<AppliedFilters>(() => ({
    range: getTodayRange(),
    keyword: '',
    userKeyword: '',
    types: getOrderManagementTypes([...DEFAULT_VISIBLE_ORDER_TYPES]),
    statuses: [...DEFAULT_ORDER_STATUSES],
    paymentMethods: [],
    invoiceStatuses: [],
  }))
  const [refundTarget, setRefundTarget] = useState<TopUpStatsItem | null>(null)
  const [detailsTarget, setDetailsTarget] = useState<TopUpStatsItem | null>(
    null
  )
  const [statisticsOpen, setStatisticsOpen] = useState(false)
  const [statisticsRange, setStatisticsRange] = useState<StatsRange>(
    getLastSevenDaysRange
  )
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  })

  const refundMutation = useMutation({
    mutationFn: async (item: TopUpStatsItem) => {
      if (!item.topup_id || !item.refund_supported) {
        throw new Error(t('This order cannot be refunded'))
      }
      const response = await refundTopUp(
        item.topup_id,
        item.status === 'refund_pending' || item.status === 'refund_confirmed'
      )
      if (!response.success) {
        throw createServerError(response, t('Failed to refund order'))
      }
      return item
    },
    onSuccess: async () => {
      toast.success(t('Order refunded successfully'))
      setRefundTarget(null)
      await queryClient.invalidateQueries({ queryKey: ['admin-topup-stats'] })
      await queryClient.invalidateQueries({
        queryKey: ['admin-topup-daily-stats'],
      })
    },
    onError: async (error) => {
      handleServerError(error, t('Failed to refund order'))
      await queryClient.invalidateQueries({ queryKey: ['admin-topup-stats'] })
    },
  })
  const updatingKey = refundMutation.isPending
    ? refundMutation.variables?.id
    : undefined
  const columns = useTopUpStatsColumns({
    onRefund: setRefundTarget,
    onViewDetails: setDetailsTarget,
    updatingKey,
  })

  const startTime = Math.floor(appliedFilters.range.start.getTime() / 1000)
  const endTime = Math.floor(appliedFilters.range.end.getTime() / 1000)
  const query = useQuery({
    queryKey: [
      'admin-topup-stats',
      startTime,
      endTime,
      appliedFilters.keyword,
      appliedFilters.userKeyword,
      appliedFilters.types.join(','),
      appliedFilters.statuses.join(','),
      appliedFilters.paymentMethods.join(','),
      appliedFilters.invoiceStatuses.join(','),
      pagination.pageIndex,
      pagination.pageSize,
    ],
    queryFn: async () => {
      const response = await getTopUpStats({
        start_time: startTime,
        end_time: endTime,
        keyword: appliedFilters.keyword || undefined,
        user_keyword: appliedFilters.userKeyword || undefined,
        types: appliedFilters.types.join(',') || undefined,
        status: appliedFilters.statuses.join(',') || undefined,
        payment_method: appliedFilters.paymentMethods.join(',') || undefined,
        invoice_status: appliedFilters.invoiceStatuses.join(',') || undefined,
        p: pagination.pageIndex + 1,
        page_size: pagination.pageSize,
      })
      if (!response.success || !response.data) {
        throw createServerError(response, t('Failed to load order history'))
      }
      return response.data
    },
    placeholderData: (previousData) => previousData,
  })
  const { refetch } = query

  const statisticsStartTime = Math.floor(statisticsRange.start.getTime() / 1000)
  const statisticsEndTime = Math.floor(statisticsRange.end.getTime() / 1000)
  const statisticsQuery = useQuery({
    queryKey: [
      'admin-topup-daily-stats',
      statisticsStartTime,
      statisticsEndTime,
      appliedFilters.userKeyword,
      appliedFilters.keyword,
      appliedFilters.types.join(','),
      appliedFilters.statuses.join(','),
      appliedFilters.paymentMethods.join(','),
      appliedFilters.invoiceStatuses.join(','),
    ],
    enabled: statisticsOpen,
    queryFn: async () => {
      const response = await getTopUpStats({
        start_time: statisticsStartTime,
        end_time: statisticsEndTime,
        keyword: appliedFilters.keyword || undefined,
        user_keyword: appliedFilters.userKeyword || undefined,
        types: appliedFilters.types.join(',') || undefined,
        status: appliedFilters.statuses.join(',') || undefined,
        payment_method: appliedFilters.paymentMethods.join(',') || undefined,
        invoice_status: appliedFilters.invoiceStatuses.join(',') || undefined,
        include_daily: true,
        p: 1,
        page_size: 1,
      })
      if (!response.success || !response.data) {
        throw createServerError(response, t('Failed to load order history'))
      }
      return response.data.daily_stats ?? []
    },
  })

  const handleRangeChange = useCallback(
    (nextRange: { start?: Date; end?: Date }) => {
      if (!nextRange.start || !nextRange.end) return
      setRange({ start: nextRange.start, end: nextRange.end })
    },
    []
  )

  const resetFilters = useCallback(() => {
    const today = getTodayRange()
    setRange(today)
    setGlobalFilter('')
    setUserKeyword('')
    setColumnFilters(getDefaultColumnFilters())
    setAppliedFilters({
      range: today,
      keyword: '',
      userKeyword: '',
      types: getOrderManagementTypes([...DEFAULT_VISIBLE_ORDER_TYPES]),
      statuses: [...DEFAULT_ORDER_STATUSES],
      paymentMethods: [],
      invoiceStatuses: [],
    })
    setPagination((current) => ({ ...current, pageIndex: 0 }))
  }, [])

  const isToday =
    dayjs(range.start).isSame(dayjs(), 'day') &&
    dayjs(range.end).isSame(dayjs(), 'day')
  const rows = query.data?.items ?? []
  const typeQuotas = query.data?.type_quotas ?? emptyTypeQuotas
  const lotteryQuota = getLotteryNetQuota(typeQuotas)
  const totalQuota = getOrderManagementTotalQuota(typeQuotas)

  const { table } = useDataTable({
    data: rows,
    columns,
    pagination,
    columnFilters,
    onColumnFiltersChange: setColumnFilters,
    initialColumnVisibility: { payment_method: false },
    getRowId: (row) => row.id,
    onPaginationChange: setPagination,
    globalFilter,
    onGlobalFilterChange: (updater) => {
      setGlobalFilter((current) =>
        typeof updater === 'function' ? updater(current) : updater
      )
    },
    manualPagination: true,
    manualFiltering: true,
    totalCount: query.data?.total ?? 0,
  })

  const readStringFilter = useCallback(
    (columnId: string) =>
      (columnFilters.find((filter) => filter.id === columnId)?.value as
        | string[]
        | undefined) ?? [],
    [columnFilters]
  )
  const handleSearch = useCallback(() => {
    const selectedTypes = readStringFilter('type')
    const nextFilters: AppliedFilters = {
      range,
      keyword: globalFilter.trim(),
      userKeyword: userKeyword.trim(),
      types: getOrderManagementTypes(selectedTypes),
      statuses: readStringFilter('status'),
      paymentMethods: readStringFilter('payment_method'),
      invoiceStatuses: readStringFilter('invoice_status'),
    }
    const filtersChanged = !areAppliedFiltersEqual(appliedFilters, nextFilters)
    const pageChanged = pagination.pageIndex !== 0

    if (filtersChanged) {
      setAppliedFilters(nextFilters)
    }
    setPagination((current) => ({ ...current, pageIndex: 0 }))

    // React Query only runs again when its key changes. Re-submit an
    // unchanged first-page search explicitly so the Search button always
    // represents a real server query.
    if (!filtersChanged && !pageChanged) {
      void refetch()
    }
  }, [
    appliedFilters,
    globalFilter,
    pagination.pageIndex,
    range,
    readStringFilter,
    refetch,
    userKeyword,
  ])

  const facets = (
    <div className='order-last grid w-full min-w-0 grid-cols-2 gap-2 lg:grid-cols-4'>
      <DataTableFacetedFilter
        column={table.getColumn('type')}
        title={t('Type')}
        className='w-full min-w-0 justify-start'
        options={[
          {
            label: t('Online Top-up'),
            value: 'online_topup',
          },
          {
            label: t('Redemption Code'),
            value: 'redemption',
          },
          {
            label: t('Admin Adjustment'),
            value: 'admin_adjustment',
          },
          {
            label: t('Lottery Reward'),
            value: 'lottery_reward',
          },
          {
            label: t('Lottery Reward Reversal'),
            value: 'lottery_reversal',
          },
        ]}
      />
      <DataTableFacetedFilter
        column={table.getColumn('invoice_status')}
        title={t('Invoice status')}
        className='w-full min-w-0 justify-start'
        options={[
          { label: t('Not invoiced'), value: '0' },
          { label: t('Invoiced'), value: '1' },
          { label: t('Returned'), value: '2' },
        ]}
      />
      <DataTableFacetedFilter
        column={table.getColumn('status')}
        title={t('Order status')}
        className='w-full min-w-0 justify-start'
        options={[
          { label: t('Success'), value: 'success' },
          { label: t('Refund pending'), value: 'refund_pending' },
          {
            label: t('Refund confirmed, quota adjustment pending'),
            value: 'refund_confirmed',
          },
          { label: t('Refunded'), value: 'refunded' },
          { label: t('Pending'), value: 'pending' },
          { label: t('Failed'), value: 'failed' },
          { label: t('Expired'), value: 'expired' },
        ]}
      />
      <DataTableFacetedFilter
        column={table.getColumn('payment_method')}
        title={t('Top-up method')}
        className='w-full min-w-0 justify-start'
        options={[
          { label: t('Alipay'), value: 'alipay' },
          { label: t('WeChat Pay'), value: 'wxpay' },
          { label: 'Stripe', value: 'stripe' },
          { label: 'Waffo', value: 'waffo' },
          { label: 'Creem', value: 'creem' },
          { label: t('Balance'), value: 'balance' },
        ]}
      />
    </div>
  )
  const activeFacetCount = [
    'type',
    'invoice_status',
    'status',
    'payment_method',
  ].filter((id) => readStringFilter(id).length > 0).length

  return (
    <>
      <SectionPageLayout fixedContent>
        <SectionPageLayout.Title>
          <span className='flex items-center gap-2.5'>
            <IconBadge tone='primary' size='title'>
              <ReceiptText />
            </IconBadge>
            {t('Order Management')}
          </span>
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <Button
            type='button'
            variant='outline'
            size='default'
            onClick={() => setStatisticsOpen(true)}
          >
            <BarChart3 data-icon='inline-start' />
            {t('Top-up Stats')}
          </Button>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div className='flex h-full min-h-0 flex-col gap-3'>
            <DataTableToolbar
              table={table}
              className='bg-card/50 min-w-0 shrink-0 rounded-lg border p-2.5 sm:p-3'
              customSearch={
                <div className='grid w-full min-w-0 grid-cols-2 gap-2 sm:flex-1 sm:basis-[42rem] sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center'>
                  <CompactDateTimeRangePicker
                    start={range.start}
                    end={range.end}
                    onChange={handleRangeChange}
                    className='h-auto min-h-8 min-w-0 py-1 text-xs max-sm:col-span-2 [&>span]:text-balance [&>span]:whitespace-normal'
                  />
                  <Input
                    value={globalFilter}
                    onChange={(event) => setGlobalFilter(event.target.value)}
                    aria-label={t('Search by order number...')}
                    placeholder={t('Search by order number...')}
                  />
                  <Input
                    value={userKeyword}
                    onChange={(event) => setUserKeyword(event.target.value)}
                    aria-label={t('Search users by ID or name...')}
                    placeholder={t('Search users by ID or name...')}
                  />
                </div>
              }
              additionalSearch={isMobile ? facets : undefined}
              expandable={isMobile ? undefined : facets}
              hasExpandedActiveFilters={activeFacetCount > 0}
              expandedActiveFilterCount={activeFacetCount}
              hasAdditionalFilters={
                !isToday ||
                userKeyword.trim() !== '' ||
                globalFilter.trim() !== ''
              }
              leftActions={
                <TopUpStatsSummaryRail
                  typeQuotas={typeQuotas}
                  lotteryQuota={lotteryQuota}
                  totalQuota={totalQuota}
                  loading={query.isLoading}
                />
              }
              onReset={resetFilters}
              onSearch={handleSearch}
              searchLoading={query.isFetching}
              hideViewOptions={isMobile}
              mobileCollapsibleFilters
            />
            <DataTablePage
              table={table}
              columns={columns}
              isLoading={query.isLoading}
              isFetching={query.isFetching}
              emptyTitle={
                query.isError
                  ? t('Failed to load order history')
                  : t('No billing records found')
              }
              emptyDescription={
                query.isError
                  ? query.error.message
                  : t('Try adjusting your search')
              }
              className='flex-1'
              pinnedColumns={[{ columnId: 'actions', side: 'right' }]}
              skeletonKeyPrefix='topup-stats-skeleton'
              applyHeaderSize
              tableClassName={
                !query.isLoading && rows.length === 0
                  ? '[&_[data-slot=table]]:h-full'
                  : undefined
              }
              mobile={
                <TopUpStatsMobileList
                  rows={rows}
                  isLoading={query.isLoading}
                  isFetching={query.isFetching && !query.isLoading}
                  emptyTitle={
                    query.isError
                      ? t('Failed to load order history')
                      : t('No billing records found')
                  }
                  emptyDescription={
                    query.isError
                      ? query.error.message
                      : t('Try adjusting your search')
                  }
                  onRefund={setRefundTarget}
                  onViewDetails={setDetailsTarget}
                  updatingKey={updatingKey}
                />
              }
            />
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <ConfirmDialog
        className='[overflow-wrap:anywhere] data-[size=default]:sm:max-w-md'
        open={refundTarget !== null}
        onOpenChange={(open) => {
          if (!open && !refundMutation.isPending) setRefundTarget(null)
        }}
        title={t(
          refundTarget?.status === 'success' ? 'Refund order' : 'Sync status'
        )}
        desc={
          refundTarget?.status !== 'success'
            ? t(
                'Query the payment provider and complete local refund settlement only after the refund is confirmed. No new refund will be submitted.'
              )
            : t(
                'Refund the full payment for {{tradeNo}} and remove the credited quota from the user account? This action cannot be undone.',
                { tradeNo: refundTarget?.reference ?? '' }
              )
        }
        confirmText={t(
          refundTarget?.status === 'success' ? 'Confirm refund' : 'Sync status'
        )}
        destructive
        isLoading={refundMutation.isPending}
        handleConfirm={() => {
          if (refundTarget) refundMutation.mutate(refundTarget)
        }}
      >
        {refundTarget && (
          <dl className='bg-muted/50 grid grid-cols-2 gap-3 rounded-lg p-3 text-sm'>
            <div>
              <dt className='text-muted-foreground text-xs'>{t('User')}</dt>
              <dd className='mt-1 font-medium'>
                {refundTarget.username || refundTarget.display_name} · #
                {refundTarget.user_id}
              </dd>
            </div>
            <div className='text-end'>
              <dt className='text-muted-foreground text-xs'>
                {t('Payment amount')}
              </dt>
              <dd className='mt-1 font-semibold tabular-nums'>
                {formatNumber(refundTarget.money)}
              </dd>
            </div>
          </dl>
        )}
      </ConfirmDialog>
      <TopUpStatsDetailsDialog
        item={detailsTarget}
        onOpenChange={(open) => {
          if (!open) setDetailsTarget(null)
        }}
      />
      <TopUpStatsSummaryDialog
        open={statisticsOpen}
        onOpenChange={setStatisticsOpen}
        dailyStats={statisticsQuery.data ?? []}
        dailyStatsLoading={statisticsQuery.isLoading}
        dailyStatsError={statisticsQuery.isLoadingError}
        onRetry={() => void statisticsQuery.refetch()}
        statisticsRange={statisticsRange}
        onStatisticsRangeChange={(nextRange) => {
          if (nextRange.start && nextRange.end) {
            setStatisticsRange({ start: nextRange.start, end: nextRange.end })
          }
        }}
      />
    </>
  )
}
