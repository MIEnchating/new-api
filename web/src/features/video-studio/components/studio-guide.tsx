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
import { ArrowLeft, ArrowRight, Check, CircleHelp } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useMediaQuery } from '@/hooks/use-media-query'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

export function StudioGuide(props: {
  userId: number
  autoStart: boolean
  disabled: boolean
  stacked: boolean
  onStart: () => void
}) {
  const { t, i18n } = useTranslation()
  const shortScreen = useMediaQuery('(max-height: 620px)')
  const landscape = useMediaQuery('(max-height: 540px)')
  const storageKey = `code-animation-guide-v1:${props.userId}`
  const [open, setOpen] = useState(() => {
    if (props.disabled || !props.autoStart) return false
    try {
      return localStorage.getItem(storageKey) !== 'seen'
    } catch {
      return false
    }
  })
  const [index, setIndex] = useState(0)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const highlight = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const steps = [
    {
      target: 'video-studio-prompt',
      title: t('Create animation'),
      description: t(
        'Describe what moves, how long it lasts and what it sounds like. Try an example if you need a starting point.'
      ),
    },
    {
      target: 'studio-model',
      title: t('Text model'),
      description: t(
        'Choose a group and a text model to write the animation code. Leave the API protocol on automatic unless your provider requires a specific one.'
      ),
    },
    {
      target: 'animation-effort',
      title: t('Reasoning level'),
      description: t(
        'Start low for a quick draft. Higher levels can help with complex scenes but may take longer and cost more.'
      ),
    },
    {
      target: 'studio-generate',
      title: t('Generate preview'),
      description: t(
        'Generation starts here. Shared code, scenes and audio are billed separately. Automatic recovery can add up to two billed requests.'
      ),
    },
    {
      target: 'studio-preview',
      title: t('Preview'),
      description: t(
        'Select a scene below the player to jump to it. Once your animation is ready, you can view the code or choose a resolution and frame rate for download.'
      ),
    },
    {
      target: 'studio-works',
      title: t('My animations'),
      description: t(
        'Submit an animation from the preview to share it in the gallery after approval. Manage your submissions here.'
      ),
    },
  ]
  const step = steps[index]
  const last = index === steps.length - 1
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  useLayoutEffect(() => {
    if (!open) return
    const target = document.querySelector<HTMLElement>(`#${step.target}`)
    if (!target) return
    const element =
      shortScreen && step.target === 'studio-preview'
        ? (target.querySelector<HTMLElement>('[data-slot="carousel"]') ??
          target)
        : target
    setAnchor(element)
    let block: ScrollLogicalPosition = 'nearest'
    if (props.stacked && step.target === 'studio-preview') block = 'center'
    else if (shortScreen && props.stacked && !last) block = 'end'
    element.scrollIntoView({ block, inline: 'nearest' })
    // A page transition can move a control without resizing it or scrolling.
    // Only measure the active step and only update the overlay when it moved.
    let previous: DOMRect | undefined
    let frame: number
    const sync = () => {
      if (!highlight.current) return
      frame = requestAnimationFrame(sync)
      const box = element.getBoundingClientRect()
      if (
        previous &&
        previous.left === box.left &&
        previous.top === box.top &&
        previous.width === box.width &&
        previous.height === box.height
      ) {
        return
      }
      previous = box
      const radius =
        Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0
      Object.assign(highlight.current.style, {
        top: `${box.top - 5}px`,
        left: `${box.left - 5}px`,
        width: `${box.width + 10}px`,
        height: `${box.height + 10}px`,
        borderRadius: `${Math.max(12, radius + 5)}px`,
      })
    }
    sync()
    return () => cancelAnimationFrame(frame)
  }, [open, step.target, props.stacked, shortScreen, last])

  const changeOpen = (show: boolean) => {
    setOpen(show)
    if (show) {
      props.onStart()
      setIndex(0)
      return
    }
    try {
      localStorage.setItem(storageKey, 'seen')
    } catch {
      // The tour can still be opened manually when storage is disabled.
    }
  }

  let side: 'bottom' | 'top' | 'left' | 'right' = 'right'
  if (last) side = 'bottom'
  else if (props.stacked) side = landscape || index > 0 ? 'top' : 'bottom'
  else if (step.target === 'studio-preview') side = 'left'

  return (
    <Popover modal open={open} onOpenChange={changeOpen}>
      <PopoverTrigger
        render={<Button type='button' size='sm' variant='ghost' />}
        disabled={props.disabled}
        aria-label={t('Quick tour')}
        title={t('Quick tour')}
        className='text-muted-foreground max-sm:size-7 max-sm:p-0'
      >
        <CircleHelp aria-hidden />
        <span className='max-sm:hidden'>{t('Quick tour')}</span>
      </PopoverTrigger>
      {open &&
        createPortal(
          <div
            ref={highlight}
            data-slot='studio-guide-highlight'
            aria-hidden
            className='border-primary pointer-events-none fixed z-[49] rounded-2xl border-2 shadow-[0_0_0_200vmax_rgb(2_6_23/0.48)]'
          />,
          document.body
        )}
      <PopoverContent
        anchor={anchor}
        side={side}
        sideOffset={landscape ? 12 : 18}
        collisionPadding={12}
        collisionAvoidance={
          shortScreen ? { side: 'shift', align: 'shift' } : undefined
        }
        initialFocus={next}
        className={cn(
          'max-h-[calc(100dvh-1.5rem)] w-[min(21rem,calc(100vw-1.5rem))] gap-3 overflow-y-auto rounded-2xl p-4 shadow-xl',
          landscape && 'w-[min(26rem,calc(100vw-1.5rem))] gap-1.5 p-3'
        )}
      >
        <div className='flex items-center justify-between'>
          <div className='text-primary flex items-center gap-2 text-xs font-medium tabular-nums'>
            {t('Quick tour')}
            <span>
              {formatNumber(index + 1, locale)} /{' '}
              {formatNumber(steps.length, locale)}
            </span>
          </div>
          <PopoverClose
            render={<Button type='button' variant='ghost' size='xs' />}
            className='text-muted-foreground -mr-1'
          >
            {t('Skip tour')}
          </PopoverClose>
        </div>
        <div
          aria-live='polite'
          aria-atomic='true'
          className={landscape ? 'space-y-0' : 'space-y-1.5'}
        >
          <PopoverTitle className='text-base font-semibold'>
            {step.title}
          </PopoverTitle>
          <PopoverDescription className='leading-relaxed'>
            {step.description}
          </PopoverDescription>
        </div>
        <div className='flex flex-wrap justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={index === 0}
            onClick={() => setIndex(index - 1)}
          >
            <ArrowLeft aria-hidden />
            {t('Previous')}
          </Button>
          <Button
            ref={next}
            type='button'
            onClick={() => (last ? changeOpen(false) : setIndex(index + 1))}
          >
            {last ? t('Done') : t('Next')}
            {last ? <Check aria-hidden /> : <ArrowRight aria-hidden />}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
