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
import { Brain, Cpu, Layers3 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'

import type { AnimationProtocol } from '../hooks/use-animation-generation'
import {
  reasoningLevels,
  type GenerationSettings,
  type ReasoningLevel,
} from '../types'

function useReasoningLabels() {
  const { t } = useTranslation()
  return {
    default: t('Default'),
    none: t('Off'),
    minimal: t('Minimal'),
    low: t('Low'),
    medium: t('Medium'),
    high: t('High'),
    xhigh: t('Extra high'),
    max: t('Max'),
  }
}

interface SettingSelectProps<T extends string> {
  value: T
  onChange: (value: T) => void
  disabled: boolean
}

function SettingSelect<T extends string>(
  props: SettingSelectProps<T> & {
    id: string
    label: string
    items: { value: T; label: string }[]
  }
) {
  return (
    <div className='flex min-w-0 flex-col gap-2'>
      <label className='truncate text-sm font-medium' htmlFor={props.id}>
        {props.label}
      </label>
      <Select
        value={props.value}
        items={props.items}
        disabled={props.disabled}
        onValueChange={(value) => {
          if (value) props.onChange(value)
        }}
      >
        <SelectTrigger
          id={props.id}
          aria-label={props.label}
          className='data-[size=default]:h-9 lg:data-[size=default]:h-10'
        >
          <SelectValue className='min-w-0 truncate text-xs' />
        </SelectTrigger>
        <SelectContent align='end' alignItemWithTrigger={false}>
          {props.items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function ReasoningSelect(props: SettingSelectProps<ReasoningLevel>) {
  const { t } = useTranslation()
  const labels = useReasoningLabels()
  return (
    <SettingSelect
      {...props}
      id='animation-effort'
      label={t('Reasoning level')}
      items={reasoningLevels.map((value) => ({ value, label: labels[value] }))}
    />
  )
}

export function ProtocolSelect({
  automatic,
  ...props
}: SettingSelectProps<AnimationProtocol> & {
  automatic: Exclude<AnimationProtocol, 'auto'>
}) {
  const { t } = useTranslation()
  const names = {
    messages: 'Messages',
    responses: 'Responses',
    chat: 'Chat Completions',
  }
  return (
    <SettingSelect<AnimationProtocol>
      {...props}
      id='animation-protocol'
      label={t('API protocol')}
      items={[
        {
          value: 'auto',
          label: t('Automatic ({{vendor}})', { vendor: names[automatic] }),
        },
        { value: 'responses', label: t('OpenAI Responses') },
        { value: 'messages', label: t('Anthropic Messages') },
        { value: 'chat', label: t('OpenAI Chat Completions') },
      ]}
    />
  )
}

export function AnimationSettings({
  work,
  compact,
  highlightModel,
}: {
  work: GenerationSettings
  compact?: boolean
  highlightModel?: boolean
}) {
  const { t } = useTranslation()
  const labels = useReasoningLabels()
  if (compact) {
    const settings = [
      {
        icon: Layers3,
        name: t('Group'),
        value: work.group,
        className: highlightModel && 'ml-auto',
      },
      {
        icon: Cpu,
        name: t('Model'),
        value: work.model,
        className:
          highlightModel &&
          'bg-primary/10 text-foreground order-first rounded-md px-2 py-1 font-medium [&>svg]:text-primary',
      },
      { icon: Brain, name: t('Reasoning level'), value: labels[work.effort] },
    ]
    return (
      <div className='text-muted-foreground flex min-w-0 items-center gap-2 text-xs sm:gap-3'>
        {settings.map(({ icon: Icon, name, value, className }) => (
          <span
            key={name}
            title={`${name} · ${value}`}
            className={cn(
              'flex min-w-0 items-center gap-1 last:shrink-0',
              className
            )}
          >
            <Icon aria-hidden className='size-3.5 shrink-0' />
            <span className='sr-only'>{name}</span>
            <span className='truncate'>{value}</span>
          </span>
        ))}
      </div>
    )
  }
  return (
    <div className='flex min-w-0 flex-wrap items-center gap-1.5 text-xs'>
      <GroupBadge
        group={work.group}
        label={`${t('Group')} ${work.group}`}
        title={work.group}
        size='sm'
        className='max-w-full text-xs'
      />
      <Badge variant='secondary' className='max-w-full' title={work.model}>
        <Cpu aria-hidden />
        <span className='sr-only'>{t('Model')}</span>
        <span className='truncate'>{work.model}</span>
      </Badge>
      <Badge variant='outline' className='text-muted-foreground max-w-full'>
        <Brain aria-hidden />
        <span>{t('Reasoning level')}</span>
        <span className='text-foreground'>{labels[work.effort]}</span>
      </Badge>
    </div>
  )
}
