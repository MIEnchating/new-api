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
import { Brain, Clock3, Gauge } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { formatThroughput } from '@/features/performance-metrics/lib/format'
import { ReasoningEffortBadge } from '@/features/usage-logs/components/model-badge'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { IntelligenceCardLoading } from './intelligence-card-loading'
import { IntelligenceExternalResult } from './intelligence-external-result'
import { getIntelligenceQuestionName } from './intelligence-labels'
import { IntelligencePreview } from './intelligence-preview'
import type { IntelligenceCardData } from './intelligence-results'

export const IntelligenceResultCard = memo(function IntelligenceResultCard(
  props: IntelligenceCardData & {
    showGroup: boolean
    onGroupSelect: (group: string) => void
  }
) {
  const { t, i18n } = useTranslation()
  const displayTask = props.fallback?.task ?? props.task
  const channel = props.fallback?.channel ?? props.channel
  const effort =
    displayTask.groups?.find(
      (entry) => entry.group === props.group && entry.model === props.model
    )?.reasoning_effort || displayTask.reasoning_effort
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const groupLabel = props.group || t('Ungrouped')
  const date = new Date(displayTask.created_at * 1000)
  const dateLabel = date.toLocaleString(locale)
  const questionName = channel
    ? getIntelligenceQuestionName(channel.question_name, t)
    : ''
  const active = props.status === 'running' || props.status === 'pending'
  const retryCount = props.channel?.retry_count ?? 0
  const tps = channel?.tokens_per_second
  const throughput = typeof tps === 'number' ? formatThroughput(tps) : ''
  const percent =
    props.counts && props.counts.total > 0
      ? Math.min(
          100,
          Math.round((props.counts.processed * 100) / props.counts.total)
        )
      : null
  let statusLabel = t('Pending')
  if (props.status === 'running') statusLabel = t('Running')
  if (props.status === 'succeeded') statusLabel = t('Completed')
  if (props.status === 'failed') statusLabel = t('Failed')
  let error = props.channel?.error ?? props.task.error
  if (!channel && props.status === 'failed' && !error) {
    error = 'Intelligence test request failed'
  }
  const hasPreview =
    channel && (channel.has_html || (!error && !channel.external_result))
  const showProgress = active && !channel && !error
  const pending = props.status === 'pending'
  const completedCount = !channel && props.counts && props.counts.total > 0 && (
    <span className='tabular-nums'>
      {formatNumber(props.counts.processed, locale)} /{' '}
      {formatNumber(props.counts.total, locale)}
    </span>
  )
  const assessment = channel?.external_result
  const localFallback = channel?.fallback_source === 'local'
  let ribbonLabel = statusLabel
  let ribbonColor = 'bg-primary text-primary-foreground'
  if (props.fallback) {
    ribbonLabel = t('Previous result')
  } else if (error) {
    ribbonColor = 'bg-destructive text-destructive-foreground'
  } else if (localFallback) {
    ribbonLabel = t('Local question bank')
  } else if (assessment?.label === '参考') {
    ribbonLabel = t('For reference')
  } else if (assessment?.quality === 'normal') {
    ribbonLabel = assessment.label || t('Normal')
    ribbonColor = 'bg-success text-success-foreground'
  } else if (
    assessment?.quality === 'degraded' ||
    assessment?.quality === 'suspicious'
  ) {
    ribbonLabel = assessment.label || t('Suspected degradation')
    ribbonColor = 'bg-warning text-warning-foreground'
  } else if (assessment) {
    ribbonLabel = assessment.label || t('Unknown')
  }
  const previewLabel = [groupLabel, props.model, questionName]
    .filter(Boolean)
    .join(' · ')

  return (
    <Card
      data-card-hover='false'
      className='hover:border-primary/40 relative min-w-0 gap-0 overflow-hidden rounded-xl border py-0 shadow-xs ring-0 transition-colors'
    >
      <CardHeader className='order-last min-w-0 shrink-0 grid-cols-1 content-start gap-2 rounded-none border-t px-4 py-3'>
        <div className='flex min-h-6 min-w-0 items-center justify-between gap-2'>
          <div className='flex min-w-0 flex-1 items-center gap-1.5'>
            <CardTitle
              aria-label={`${t('Model')}: ${props.model}`}
              title={props.model}
              className='min-w-0 truncate font-mono text-[15px] font-semibold'
            >
              {props.model}
            </CardTitle>
            {effort && (
              <span
                className='bg-muted/70 text-muted-foreground inline-flex max-w-[45%] shrink-0 items-center rounded-md pl-1.5'
                role='img'
                aria-label={`${t('Reasoning Effort')}: ${effort}`}
                title={t('Reasoning Effort')}
              >
                <Brain className='size-3.5 shrink-0' aria-hidden='true' />
                <ReasoningEffortBadge effort={effort} />
              </span>
            )}
          </div>
          {props.showGroup ? (
            <Button
              variant='ghost'
              size='sm'
              aria-label={t('Filter by group {{group}}', {
                group: groupLabel,
              })}
              className='bg-primary/10 h-auto min-h-6 max-w-[40%] min-w-0 justify-start rounded-md p-0'
              onClick={() => props.onGroupSelect(props.group)}
            >
              <GroupBadge
                group={props.group}
                label={groupLabel}
                className='text-foreground rounded-md px-2 text-xs'
                aria-label={`${t('Group')}: ${groupLabel}`}
              />
            </Button>
          ) : (
            <span className='bg-primary/10 inline-flex max-w-[40%] min-w-0 rounded-md'>
              <GroupBadge
                group={props.group}
                label={groupLabel}
                className='text-foreground rounded-md px-2 text-xs'
              />
            </span>
          )}
        </div>
        <div className='text-muted-foreground flex min-w-0 items-center gap-2 text-xs tabular-nums'>
          {props.fallback && !hasPreview && (
            <Badge variant='secondary'>{t('Previous result')}</Badge>
          )}
          {showProgress && completedCount}
          {!showProgress && !hasPreview && !props.fallback && (
            <Badge
              variant={props.status === 'failed' ? 'destructive' : 'secondary'}
              className='shrink-0 text-[10px]'
            >
              {statusLabel}
            </Badge>
          )}
          {questionName && (
            <span className='min-w-0 truncate' title={questionName}>
              {questionName}
            </span>
          )}
          <time
            className='ml-auto shrink-0'
            dateTime={date.toISOString()}
            title={dateLabel}
          >
            {date.toLocaleString(locale, {
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            })}
          </time>
        </div>
        <div className='border-border/70 text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t pt-2 text-xs tabular-nums empty:hidden'>
          {retryCount > 0 ? (
            <span>
              {t('Retry Times')}: {formatNumber(retryCount, locale)}
            </span>
          ) : null}
          {channel && (
            <span
              className='inline-flex items-center gap-1.5 font-medium'
              title={t('Latency')}
            >
              <Clock3 aria-hidden='true' className='size-3.5' />
              {formatNumber(channel.latency_ms / 1000, locale)} {t('seconds')}
            </span>
          )}
          {typeof tps === 'number' &&
            Number.isFinite(tps) &&
            tps > 0 &&
            !channel?.error && (
              <span
                className='text-foreground ml-auto inline-flex items-center gap-1.5 font-medium'
                title={
                  channel?.average_tps
                    ? t('Average TPS')
                    : t('Sustained tokens per second')
                }
              >
                <Gauge aria-hidden='true' className='text-primary size-3.5' />
                {channel?.average_tps ? t('Average TPS') : 'TPS'}{' '}
                {throughput.replace(/ t\/s$/, '')}
              </span>
            )}
          {!showProgress && completedCount}
        </div>
        {props.fallback && (
          <p className='text-muted-foreground text-xs' role='status'>
            {t('Latest test failed; showing the last successful result.')}
          </p>
        )}
      </CardHeader>
      <div
        data-slot='intelligence-card-content'
        aria-busy={active}
        className='bg-muted/30 relative aspect-[4/3] shrink-0 overflow-hidden'
      >
        {showProgress && (
          <IntelligenceCardLoading
            pending={pending}
            label={statusLabel}
            progressLabel={`${t('Progress')}: ${props.group} · ${props.model}`}
            value={pending ? (percent ?? 0) : percent || null}
          />
        )}
        {!showProgress &&
          (channel && hasPreview ? (
            <div className='absolute inset-0 overflow-hidden'>
              <IntelligencePreview
                variant='gallery'
                version={channel.revision || displayTask.retry?.revision}
                taskId={displayTask.task_id}
                channelId={channel.channel_id}
                group={channel.group}
                model={channel.model}
                questionIndex={channel.question_index}
                label={
                  error || localFallback ? (
                    <>
                      <span className='block'>{previewLabel}</span>
                      {localFallback && (
                        <span className='mt-2 block'>
                          {t('Local question bank')}
                        </span>
                      )}
                      {error && (
                        <span className='text-destructive block'>
                          {t(error)}
                        </span>
                      )}
                    </>
                  ) : (
                    previewLabel
                  )
                }
              />
              {(assessment || error || localFallback) && (
                <span className='pointer-events-none absolute top-0 right-0 z-10 size-28 overflow-hidden'>
                  <span
                    className={cn(
                      'absolute top-8 -right-9 w-40 rotate-45 px-8 py-1 text-center text-[10px] leading-tight font-semibold shadow-sm',
                      ribbonColor
                    )}
                  >
                    {ribbonLabel}
                  </span>
                </span>
              )}
            </div>
          ) : (
            <div
              className='absolute inset-0 flex flex-col overflow-auto p-4 pb-10'
              role={error && !props.fallback ? 'alert' : undefined}
            >
              {channel?.external_result && (!error || props.fallback) ? (
                <IntelligenceExternalResult
                  result={channel.external_result}
                  className='shrink-0'
                />
              ) : (
                <div className='my-auto'>
                  <ErrorState
                    title={
                      error
                        ? t('Failed')
                        : t('Intelligence test returned no output')
                    }
                    description={error ? t(error) : undefined}
                    className='min-h-0 gap-2 p-0 [overflow-wrap:anywhere] [&_[data-slot=empty-description]]:text-xs'
                  />
                </div>
              )}
            </div>
          ))}
        {!active && !channel && !error && percent !== null && (
          <Progress
            value={percent}
            aria-label={`${t('Progress')}: ${props.group} · ${props.model}`}
            className='absolute inset-x-4 bottom-4'
          />
        )}
      </div>
    </Card>
  )
})
