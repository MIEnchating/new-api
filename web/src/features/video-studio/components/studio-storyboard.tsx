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
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  type CarouselApi,
} from '@/components/ui/carousel'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { VideoSpec } from '../types'

interface StoryboardProps {
  scenes: NonNullable<VideoSpec['scenes']>
  duration: number
  current?: number
  onSeek?: (time: number) => void
}

export function StudioStoryboard(props: StoryboardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [api, setApi] = useState<CarouselApi>()
  const [overflow, setOverflow] = useState(false)
  const active = props.scenes.findIndex(
    (scene) => scene.start === props.current
  )
  useEffect(() => {
    if (!api) return
    const sync = () => {
      setOverflow(api.canScrollPrev() || api.canScrollNext())
      if (active >= 0) api.scrollTo(active)
    }
    sync()
    api.on('reInit', sync)
    return () => {
      api.off('reInit', sync)
    }
  }, [api, active])
  return (
    <Carousel
      setApi={setApi}
      opts={{ align: 'start', containScroll: 'keepSnaps' }}
      role='group'
      aria-label={t('Storyboard')}
      className={cn('min-w-0 shrink-0', overflow && 'px-8')}
    >
      <CarouselContent className='-ml-1.5'>
        {props.scenes.map((scene, index) => (
          <CarouselItem key={scene.start} className='grow basis-32 py-1 pl-1.5'>
            <Button
              type='button'
              size='sm'
              variant='ghost'
              title={scene.title}
              aria-current={active === index ? 'step' : undefined}
              disabled={!props.onSeek}
              className={cn(
                'bg-muted/50 text-muted-foreground h-12 w-full max-w-full flex-col items-start gap-0.5 px-2.5 disabled:opacity-100',
                active === index &&
                  'border-primary/30 bg-primary/10 text-foreground hover:bg-primary/15'
              )}
              onClick={() => props.onSeek?.(scene.start)}
            >
              <span
                className={cn(
                  'text-[11px] tabular-nums',
                  active === index && 'text-primary'
                )}
              >
                {t('{{duration}} sec', {
                  duration: t('{{start}}–{{end}}', {
                    start: formatNumber(scene.start, locale),
                    end: formatNumber(
                      props.scenes[index + 1]?.start ?? props.duration,
                      locale
                    ),
                  }),
                })}
              </span>
              <span className='max-w-full truncate text-xs'>{scene.title}</span>
            </Button>
          </CarouselItem>
        ))}
      </CarouselContent>
      {overflow && (
        <>
          <CarouselPrevious variant='ghost' className='left-0' />
          <CarouselNext variant='ghost' className='right-0' />
        </>
      )}
    </Carousel>
  )
}
