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
import { ChevronDown, RotateCcw, Search, SlidersHorizontal } from 'lucide-react'
import { memo, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { formatNumber } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import {
  ENDPOINT_TYPES,
  FILTER_ALL,
  QUOTA_TYPES,
  getEndpointTypeLabels,
  getQuotaTypeLabels,
} from '../constants'
import { filterByGroup, getModelQuotaType, parseTags } from '../lib/filters'
import type { PricingModel, PricingVendor } from '../types'

type FilterOption = {
  value: string
  label: string
  count?: number
  suffix?: string
  icon?: ReactNode
}

const PREVIEW_SIZE = 5

type FilterSectionProps = {
  alwaysOpen?: boolean
  search?: {
    label: string
    value: string
    onChange: (value: string) => void
  }
  title: string
  value: string
  options: FilterOption[]
  onChange: (value: string) => void
}

export interface PricingSidebarProps {
  quotaTypeFilter: string
  endpointTypeFilter: string
  vendorFilter: string
  groupFilter: string
  tagFilter: string
  onQuotaTypeChange: (value: string) => void
  onEndpointTypeChange: (value: string) => void
  onVendorChange: (value: string) => void
  onGroupChange: (value: string) => void
  onTagChange: (value: string) => void
  vendors: PricingVendor[]
  groups: string[]
  groupRatios?: Record<string, number>
  tags: string[]
  models: PricingModel[]
  hasActiveFilters: boolean
  activeFilterCount: number
  onClearFilters: () => void
  className?: string
}

function formatGroupRatio(ratio: number | undefined): string | undefined {
  if (ratio == null) return undefined
  const formatted = Number.isInteger(ratio)
    ? ratio.toString()
    : ratio.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
  return `x${formatted}`
}

function FilterChip(props: {
  row?: boolean
  option: FilterOption
  active: boolean
  onClick: () => void
}) {
  return (
    <Button
      type='button'
      variant='ghost'
      size='sm'
      onClick={props.onClick}
      aria-pressed={props.active}
      className={cn(
        'min-h-8 max-w-full min-w-0 gap-1.5 rounded-md px-2 text-[13px] font-normal',
        props.row ? 'w-full justify-start' : 'border-border/70',
        props.active &&
          'bg-primary/10 hover:bg-primary/15 border-primary/25 font-semibold'
      )}
      title={props.option.label}
    >
      {props.option.icon && (
        <span className='shrink-0'>{props.option.icon}</span>
      )}
      <span className='truncate'>{props.option.label}</span>
      {(props.option.suffix || props.option.count != null) && (
        <span
          className={cn(
            'text-muted-foreground shrink-0 text-xs tabular-nums',
            props.row && 'ml-auto',
            props.option.suffix &&
              'bg-muted min-w-11 rounded px-1.5 py-0.5 text-center font-medium',
            props.active && 'text-foreground',
            props.active && props.option.suffix && 'bg-primary/15'
          )}
        >
          {props.option.suffix ?? props.option.count}
        </span>
      )}
    </Button>
  )
}

function FilterSection(props: FilterSectionProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  const count = props.options.length - 1
  const search = count > PREVIEW_SIZE ? props.search : undefined
  const canPreview = Boolean(search) && !props.alwaysOpen
  const query = search?.value.trim().toLowerCase()
  const selected = props.options.find(
    (option) => option.value === props.value && option.value !== FILTER_ALL
  )
  let visible = props.options
  if (query) {
    visible = props.options.filter(
      (option) =>
        option.value !== FILTER_ALL &&
        option.label.toLowerCase().includes(query)
    )
  } else if (canPreview && !expanded) {
    visible = props.options.slice(0, PREVIEW_SIZE + 1)
    if (selected && !visible.includes(selected)) {
      visible[PREVIEW_SIZE] = selected
    }
  }

  const title = (
    <>
      <span className='text-foreground shrink-0 text-sm font-semibold'>
        {props.title}
      </span>
      {props.search && (
        <span
          aria-hidden
          className='text-muted-foreground text-xs tabular-nums'
        >
          {formatNumber(count)}
        </span>
      )}
    </>
  )
  const content = (
    <>
      {search && (
        <InputGroup className='bg-muted/35 mb-2 rounded-md'>
          <InputGroupAddon>
            <Search aria-hidden className='size-3.5' />
          </InputGroupAddon>
          <InputGroupInput
            type='search'
            aria-label={search.label}
            placeholder={search.label}
            value={search.value}
            onChange={(event) => search.onChange(event.target.value)}
            className='text-[13px] md:text-[13px]'
          />
        </InputGroup>
      )}
      <div
        id={listId}
        className={cn(
          'flex flex-wrap gap-1.5',
          props.search && 'flex-col gap-0.5'
        )}
      >
        {visible.length === 0 && (
          <span
            role='status'
            className='text-muted-foreground py-3 text-center text-xs'
          >
            {t('No matching results')}
          </span>
        )}
        {visible.map((option) => (
          <FilterChip
            key={option.value}
            row={Boolean(props.search)}
            option={option}
            active={props.value === option.value}
            onClick={() => {
              props.search?.onChange('')
              props.onChange(option.value)
            }}
          />
        ))}
      </div>
      {canPreview && !query && (
        <Button
          type='button'
          variant='ghost'
          size='sm'
          aria-controls={listId}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className='text-muted-foreground mt-1 w-full text-xs aria-expanded:bg-transparent'
        >
          {expanded ? t('Collapse') : t('Show All')}
          <ChevronDown
            aria-hidden
            className={cn('size-3.5', expanded && 'rotate-180')}
          />
        </Button>
      )}
    </>
  )

  if (props.alwaysOpen) {
    return (
      <section className='border-border/70 border-b pb-3'>
        <h3 className='flex items-center gap-2 py-2.5'>{title}</h3>
        {content}
      </section>
    )
  }

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className='border-border/70 border-b last:border-b-0 data-[panel-open]:pb-3'
    >
      <CollapsibleTrigger className='group flex w-full items-center gap-2 py-2.5 text-left'>
        {title}
        {!open && selected && (
          <span className='text-muted-foreground truncate text-xs'>
            {selected.label}
          </span>
        )}
        <ChevronDown
          aria-hidden
          className='text-muted-foreground ml-auto size-4 shrink-0 transition-transform group-data-[panel-open]:rotate-180'
        />
      </CollapsibleTrigger>
      <CollapsibleContent>{content}</CollapsibleContent>
    </Collapsible>
  )
}

export const PricingSidebar = memo(function PricingSidebar(
  props: PricingSidebarProps
) {
  const { t } = useTranslation()
  const [groupSearch, setGroupSearch] = useState('')
  const [vendorSearch, setVendorSearch] = useState('')
  const counts = useMemo(() => {
    const vendors = new Map<string, number>()
    const tags = new Map<string, number>()
    const endpoints = new Map<string, number>()
    for (const model of props.models) {
      if (model.vendor_name) {
        vendors.set(
          model.vendor_name,
          (vendors.get(model.vendor_name) ?? 0) + 1
        )
      }
      for (const tag of new Set(
        parseTags(model.tags).map((tag) => tag.toLowerCase())
      )) {
        tags.set(tag, (tags.get(tag) ?? 0) + 1)
      }
      for (const endpoint of new Set(model.supported_endpoint_types ?? [])) {
        endpoints.set(endpoint, (endpoints.get(endpoint) ?? 0) + 1)
      }
    }
    return { vendors, tags, endpoints }
  }, [props.models])
  const quotas = useMemo(() => {
    const models = filterByGroup(props.models, props.groupFilter)
    const totals = { all: models.length, token: 0, request: 0, task: 0 }
    for (const model of models) {
      const type = getModelQuotaType(model, props.groupFilter)
      if (type) totals[type]++
    }
    return totals
  }, [props.models, props.groupFilter])
  const quotaTypeLabels = getQuotaTypeLabels(t)
  const endpointTypeLabels = getEndpointTypeLabels(t)

  const vendorOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Vendors'),
      count: props.models.length,
    },
    ...props.vendors
      .map((vendor) => ({
        value: vendor.name,
        label: vendor.name,
        count: counts.vendors.get(vendor.name) ?? 0,
        icon: vendor.icon ? getLobeIcon(vendor.icon, 14) : undefined,
      }))
      .filter((vendor) => vendor.count > 0),
  ]

  const groupOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Groups'),
    },
    ...props.groups.map((group) => ({
      value: group,
      label: group,
      suffix: formatGroupRatio(props.groupRatios?.[group]),
    })),
  ]

  const quotaOptions: FilterOption[] = [
    {
      value: QUOTA_TYPES.ALL,
      label: quotaTypeLabels[QUOTA_TYPES.ALL],
      count: quotas.all,
    },
    {
      value: QUOTA_TYPES.TOKEN,
      label: quotaTypeLabels[QUOTA_TYPES.TOKEN],
      count: quotas.token,
    },
    {
      value: QUOTA_TYPES.REQUEST,
      label: quotaTypeLabels[QUOTA_TYPES.REQUEST],
      count: quotas.request,
    },
    {
      value: QUOTA_TYPES.TASK,
      label: quotaTypeLabels[QUOTA_TYPES.TASK],
      count: quotas.task,
    },
  ]

  const tagOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Tags'),
      count: props.models.length,
    },
    ...props.tags.map((tag) => ({
      value: tag,
      label: tag,
      count: counts.tags.get(tag.toLowerCase()) ?? 0,
    })),
  ]

  const endpointOptions: FilterOption[] = [
    {
      value: ENDPOINT_TYPES.ALL,
      label: endpointTypeLabels[ENDPOINT_TYPES.ALL],
      count: props.models.length,
    },
    ...Object.entries(endpointTypeLabels)
      .filter(([value]) => value !== ENDPOINT_TYPES.ALL)
      .map(([value, label]) => ({
        value,
        label,
        count: counts.endpoints.get(value) ?? 0,
      })),
  ]

  return (
    <aside className={cn('min-w-0', props.className)}>
      <div className='mb-1 flex min-h-8 items-center justify-between gap-2 border-b pb-2'>
        <h2 className='flex items-center gap-2 text-sm font-semibold'>
          <SlidersHorizontal aria-hidden className='text-primary size-4' />
          {t('Filter')}
          {props.hasActiveFilters && (
            <Badge variant='secondary' className='bg-primary/10 text-xs'>
              <span className='sr-only'>{t('Filters active')}</span>
              {formatNumber(props.activeFilterCount)}
            </Badge>
          )}
        </h2>
        <Button
          type='button'
          variant='ghost'
          size='sm'
          onClick={() => {
            setGroupSearch('')
            setVendorSearch('')
            props.onClearFilters()
          }}
          disabled={!props.hasActiveFilters && !groupSearch && !vendorSearch}
          className='h-7 gap-1.5 px-2 text-xs'
        >
          <RotateCcw className='size-3.5' />
          {t('Reset')}
        </Button>
      </div>

      <div className='space-y-1'>
        <FilterSection
          alwaysOpen
          search={{
            label: t('Search groups'),
            value: groupSearch,
            onChange: setGroupSearch,
          }}
          title={t('Groups')}
          value={props.groupFilter}
          options={groupOptions}
          onChange={props.onGroupChange}
        />
        <FilterSection
          search={{
            label: t('Search vendors'),
            value: vendorSearch,
            onChange: setVendorSearch,
          }}
          title={t('Vendors')}
          value={props.vendorFilter}
          options={vendorOptions}
          onChange={props.onVendorChange}
        />
        <FilterSection
          title={t('Model Tags')}
          value={props.tagFilter}
          options={tagOptions}
          onChange={props.onTagChange}
        />
        <FilterSection
          title={t('Pricing Type')}
          value={props.quotaTypeFilter}
          options={quotaOptions}
          onChange={props.onQuotaTypeChange}
        />
        <FilterSection
          title={t('Endpoint Type')}
          value={props.endpointTypeFilter}
          options={endpointOptions}
          onChange={props.onEndpointTypeChange}
        />
      </div>
    </aside>
  )
})
