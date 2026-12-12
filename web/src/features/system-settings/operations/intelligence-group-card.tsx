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
  ArrowDown01Icon,
  ArrowUp01Icon,
  Delete02Icon,
  PlayIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { Clock3, Layers3 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { OrderDragItem } from '@/components/auto-group-order-item'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { TitledCard } from '@/components/ui/titled-card'
import { cn } from '@/lib/utils'

export function IntelligenceGroupCard(props: {
  id: string
  title: string
  label: string
  schedule: string[]
  index: number
  count: number
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: boolean
  runDisabled: boolean
  onRun: () => void
  onRemove: () => void
  onMove: (direction: 'up' | 'down') => void
  children: ReactNode
}) {
  const { t } = useTranslation()
  const actions = (
    <>
      <Button
        type='button'
        variant='outline'
        size='sm'
        className='gap-1 px-2 text-xs'
        aria-label={t('Run this group')}
        title={t('Run this group')}
        disabled={props.runDisabled}
        onClick={props.onRun}
      >
        <HugeiconsIcon icon={PlayIcon} aria-hidden='true' />
        <span
          className={
            props.count === 1 ? 'hidden @min-[30rem]:inline' : undefined
          }
        >
          {t('Run this group')}
        </span>
      </Button>
      <Button
        type='button'
        variant='ghost'
        size='icon-sm'
        className='text-muted-foreground hover:text-destructive'
        aria-label={t('Remove group')}
        title={t('Remove group')}
        disabled={props.pending || props.count === 1}
        onClick={props.onRemove}
      >
        <HugeiconsIcon icon={Delete02Icon} aria-hidden='true' />
      </Button>
    </>
  )

  return (
    <OrderDragItem
      role='group'
      value={props.id}
      label={props.label}
      disabled={props.pending || props.count < 2}
      onMove={(direction) => {
        const target = props.index + (direction === 'up' ? -1 : 1)
        if (target >= 0 && target < props.count) props.onMove(direction)
      }}
      className='@container relative min-w-0'
    >
      {(handle) => (
        <Collapsible open={props.open} onOpenChange={props.onOpenChange}>
          <TitledCard
            title={
              <span className='flex min-w-0 items-center gap-2'>
                {props.count > 1 ? (
                  handle
                ) : (
                  <Layers3
                    className='text-primary size-4 shrink-0'
                    aria-hidden='true'
                  />
                )}
                <span className='truncate' title={props.title}>
                  {props.title}
                </span>
                {!props.open && props.schedule.length > 0 && (
                  <span className='text-muted-foreground flex min-w-0 items-center gap-1 text-xs font-normal tabular-nums'>
                    <Clock3 className='size-3.5 shrink-0' aria-hidden='true' />
                    <span
                      className='truncate'
                      title={props.schedule.join(', ')}
                    >
                      {props.schedule.join(', ')}
                    </span>
                  </span>
                )}
              </span>
            }
            action={
              <div className='flex flex-wrap items-center justify-end gap-1'>
                {actions}
                {props.count > 1 && (
                  <div className='flex shrink-0 gap-0.5 border-l pl-1'>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      disabled={props.pending || props.index === 0}
                      aria-label={t('Move {{group}} up', {
                        group: props.title,
                      })}
                      title={t('Move {{group}} up', { group: props.title })}
                      onClick={() => props.onMove('up')}
                    >
                      <HugeiconsIcon
                        icon={ArrowUp01Icon}
                        strokeWidth={2}
                        aria-hidden='true'
                      />
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      disabled={
                        props.pending || props.index === props.count - 1
                      }
                      aria-label={t('Move {{group}} down', {
                        group: props.title,
                      })}
                      title={t('Move {{group}} down', { group: props.title })}
                      onClick={() => props.onMove('down')}
                    >
                      <HugeiconsIcon
                        icon={ArrowDown01Icon}
                        strokeWidth={2}
                        aria-hidden='true'
                      />
                    </Button>
                  </div>
                )}
                <CollapsibleTrigger
                  aria-label={props.open ? t('Collapse') : t('Expand')}
                  title={props.open ? t('Collapse') : t('Expand')}
                  render={
                    <Button type='button' variant='ghost' size='icon-sm' />
                  }
                >
                  <HugeiconsIcon
                    icon={ArrowDown01Icon}
                    aria-hidden='true'
                    className={cn(
                      'transition-transform motion-reduce:transition-none',
                      props.open && 'rotate-180'
                    )}
                  />
                </CollapsibleTrigger>
              </div>
            }
            className='min-w-0 rounded-lg border shadow-none ring-0'
            headerClassName={cn(
              'bg-muted/40 rounded-t-lg px-3 py-2! sm:px-4 sm:py-2! [&>div]:flex-row [&>div]:items-center [&>div]:justify-between [&>div]:gap-2 [&>div>div:last-child]:w-auto',
              props.count > 1 &&
                '@max-[28rem]:[&>div]:flex-col @max-[28rem]:[&>div]:items-stretch @max-[28rem]:[&>div>div:last-child]:w-full',
              !props.open && 'border-b-0'
            )}
            titleClassName='truncate text-sm font-semibold tracking-normal sm:text-sm'
            contentClassName='p-0 sm:p-0'
            disableHoverEffect
          >
            <CollapsibleContent keepMounted>
              <div className='flex min-w-0 flex-col gap-4 p-3 @min-[28rem]:p-4'>
                {props.children}
              </div>
            </CollapsibleContent>
          </TitledCard>
        </Collapsible>
      )}
    </OrderDragItem>
  )
}
