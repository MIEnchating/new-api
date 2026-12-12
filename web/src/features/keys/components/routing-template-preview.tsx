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
import { Info, Network } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { GroupMultiplierBadge } from '@/components/group-badge'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { ApiKeyGroupRoute } from '../types'

export function RoutingTemplatePreview({
  routes,
  groups,
  models,
  sticky,
  unavailable,
}: {
  routes: ApiKeyGroupRoute[]
  groups?: Record<string, { ratio: number | string }>
  models: string[]
  sticky: boolean
  unavailable: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  return (
    <section
      aria-label={t('Template configuration')}
      className='min-w-0 space-y-3'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h3 className='flex items-center gap-2 text-sm font-semibold'>
          <Network className='text-primary size-4' aria-hidden='true' />
          {t('Template configuration')}
        </h3>
        <span className='text-muted-foreground flex items-center gap-2 text-xs'>
          {t('Group affinity')}
          <StatusBadge
            type='text'
            copyable={false}
            className='text-xs'
            variant={sticky ? 'success' : 'neutral'}
            label={sticky ? t('Enabled') : t('Disabled')}
          />
        </span>
      </div>
      <div className='overflow-hidden rounded-xl border'>
        <Table
          aria-label={t('Group routing rules')}
          className='table-fixed [&_th]:text-xs'
        >
          <TableHeader className='bg-muted/50'>
            <TableRow>
              <TableHead className='ps-3'>{t('Group')}</TableHead>
              <TableHead className='w-1/5 px-1 text-center wrap-anywhere whitespace-normal'>
                {t('Priority')}
              </TableHead>
              <TableHead className='w-[30%] px-1 text-center wrap-anywhere whitespace-normal'>
                {t('Cooldown time (seconds)')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className='[&>tr]:h-11'>
            {routes.map((route) => {
              const ratio = groups?.[route.group]?.ratio
              return (
                <TableRow
                  key={route.group}
                  className={cn(
                    route.enabled === false &&
                      'text-muted-foreground bg-muted/20'
                  )}
                >
                  <TableCell className='ps-3 whitespace-normal'>
                    <div className='flex flex-wrap items-center gap-x-2 gap-y-1'>
                      <span className='wrap-anywhere'>{route.group}</span>
                      {typeof ratio === 'number' && (
                        <GroupMultiplierBadge
                          ratio={ratio}
                          className='min-w-0'
                        />
                      )}
                      {route.enabled === false && (
                        <Badge variant='outline'>{t('Disabled')}</Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className='px-1 text-center wrap-anywhere whitespace-normal'>
                    {formatNumber(route.priority, locale)}
                  </TableCell>
                  <TableCell className='px-1 text-center wrap-anywhere whitespace-normal'>
                    {formatNumber(route.cooldown_seconds, locale)}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        <div className='flex flex-wrap items-baseline gap-x-4 gap-y-2 border-t p-3'>
          <span className='text-muted-foreground text-xs'>
            {t('Model Limits')}
          </span>
          <div className='flex max-h-28 min-w-0 flex-wrap gap-1.5 overflow-y-auto text-sm'>
            {models.length === 0
              ? t('All models')
              : models.map((model) => (
                  <Badge
                    key={model}
                    variant='secondary'
                    className='h-auto max-w-full wrap-anywhere whitespace-normal'
                  >
                    {model}
                  </Badge>
                ))}
          </div>
        </div>
      </div>
      <p
        className={cn(
          'flex items-start gap-2 text-xs leading-5',
          unavailable ? 'text-warning' : 'text-muted-foreground'
        )}
        role='status'
      >
        <Info className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
        {unavailable
          ? t('Routing template is unavailable')
          : t(
              'Group routes and model limits stay in sync with this template. Choose another routing mode to configure this key independently.'
            )}
      </p>
    </section>
  )
}
