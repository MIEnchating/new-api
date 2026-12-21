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
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'

const monitorGroupListClass =
  'w-full max-w-full min-w-0 [scrollbar-width:none] flex-nowrap justify-start gap-1.5 overflow-x-auto rounded-none bg-transparent p-1 group-data-horizontal/tabs:h-auto [&::-webkit-scrollbar]:hidden'

export function MonitorGroupList(props: {
  children: ReactNode
  listRef?: RefObject<HTMLDivElement | null>
}) {
  const { t } = useTranslation()
  const containerRef = useRef<HTMLDivElement>(null)
  const internalListRef = useRef<HTMLDivElement>(null)
  const listRef = props.listRef ?? internalListRef
  const [scrollState, setScrollState] = useState({
    overflowing: false,
    left: false,
    right: false,
  })
  const updateScrollState = useCallback(() => {
    const list = listRef.current
    const container = containerRef.current
    if (!list || !container) return
    // Measure overflow against the full row so showing the buttons cannot
    // keep them visible after the groups would otherwise fit.
    const overflowing = list.scrollWidth > container.clientWidth + 1
    const left = list.scrollLeft > 1
    const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 1
    setScrollState((previous) => {
      if (
        previous.overflowing === overflowing &&
        previous.left === left &&
        previous.right === right
      ) {
        return previous
      }
      return { overflowing, left, right }
    })
  }, [listRef])

  useEffect(() => {
    const list = listRef.current
    const container = containerRef.current
    if (!list || !container) return
    updateScrollState()
    const observer = new ResizeObserver(updateScrollState)
    observer.observe(container)
    observer.observe(list)
    for (const tab of list.children) observer.observe(tab)
    return () => observer.disconnect()
  }, [listRef, props.children, updateScrollState])

  const scrollGroups = (direction: number) => {
    const list = listRef.current
    if (!list) return
    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches
    list.scrollBy({
      left: direction * list.clientWidth * 0.8,
      behavior: reducedMotion ? 'auto' : 'smooth',
    })
  }

  return (
    <div ref={containerRef} className='flex w-full min-w-0 items-center gap-1'>
      {scrollState.overflowing && (
        <Button
          variant='outline'
          size='icon-lg'
          aria-label={t('Scroll groups left')}
          title={t('Scroll groups left')}
          disabled={!scrollState.left}
          onClick={() => scrollGroups(-1)}
        >
          <ChevronLeft aria-hidden='true' />
        </Button>
      )}
      <TabsList
        ref={listRef}
        aria-label={t('Group')}
        className={monitorGroupListClass}
        onScroll={updateScrollState}
      >
        {props.children}
      </TabsList>
      {scrollState.overflowing && (
        <Button
          variant='outline'
          size='icon-lg'
          aria-label={t('Scroll groups right')}
          title={t('Scroll groups right')}
          disabled={!scrollState.right}
          onClick={() => scrollGroups(1)}
        >
          <ChevronRight aria-hidden='true' />
        </Button>
      )}
    </div>
  )
}

export function MonitorGroupTab(props: {
  value: string
  label: string
  count: string
  accessibleLabel: string
}) {
  return (
    <TabsTrigger
      value={props.value}
      aria-label={props.accessibleLabel}
      className='group/group-tab hover:bg-muted data-active:border-primary/30 data-active:bg-primary/10 data-active:text-foreground dark:data-active:border-primary/30 dark:data-active:bg-primary/15 h-9 flex-none gap-2 rounded-md px-3 group-data-[variant=default]/tabs-list:data-active:shadow-none'
    >
      <span className='max-w-32 truncate sm:max-w-48' title={props.label}>
        {props.label}
      </span>
      <Badge
        aria-hidden='true'
        variant='secondary'
        className='bg-muted text-muted-foreground group-data-active/group-tab:bg-primary group-data-active/group-tab:text-primary-foreground h-5 min-w-5 rounded-md px-1.5 text-[11px] tabular-nums'
      >
        {props.count}
      </Badge>
    </TabsTrigger>
  )
}
