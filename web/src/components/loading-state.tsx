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
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

interface LoadingStateProps {
  className?: string
  message?: string
  size?: 'sm' | 'md' | 'lg'
  inline?: boolean
  variant?: 'default' | 'page'
}

const sizeMap = {
  sm: 'size-4',
  md: 'size-6',
  lg: 'size-8',
} as const

export function LoadingState(props: LoadingStateProps) {
  const { t } = useTranslation()
  const iconSize = sizeMap[props.size ?? 'md']

  if (props.variant === 'page') {
    return (
      <div className={cn('app-loading-screen', props.className)}>
        <div
          className='app-loading-progress'
          role='progressbar'
          aria-label={props.message ?? t('Loading...')}
        />
        <div className='app-loading-mark' aria-hidden='true'>
          <svg
            className='app-loading-traces'
            viewBox='0 0 640 240'
            fill='none'
            focusable='false'
          >
            <g>
              <path d='M80 40H160C235 40 180 120 265 120H375C460 120 405 40 480 40H560' />
              <path d='M36 120H604' />
              <path d='M80 200H160C235 200 180 120 265 120H375C460 120 405 200 480 200H560' />
            </g>
            <g className='app-loading-flow'>
              <path d='M80 40H160C235 40 180 120 265 120H375C460 120 405 40 480 40H560' />
              <path d='M36 120H604' />
              <path d='M80 200H160C235 200 180 120 265 120H375C460 120 405 200 480 200H560' />
            </g>
            <g className='app-loading-ports'>
              <circle cx='80' cy='40' r='22' />
              <circle cx='36' cy='120' r='22' />
              <circle cx='80' cy='200' r='22' />
              <circle cx='560' cy='40' r='22' />
              <circle cx='604' cy='120' r='22' />
              <circle cx='560' cy='200' r='22' />
            </g>
            <g className='app-loading-glyphs'>
              <path d='M76 35l-5 5 5 5m8-10 5 5-5 5m-2-12-4 14' />
              <path d='M26 114q0-3 3-3h14q3 0 3 3v9q0 3-3 3h-10l-6 4v-5q-1 0-1-3Z M32 118h8' />
              <path d='M71 191h18v18H71Z M71 204l6-6 5 5 3-3 4 4' />
              <path d='M560 29Q562 38 571 40Q562 42 560 51Q558 42 549 40Q558 38 560 29Z' />
              <path d='M604 109l10 6v10l-10 6-10-6v-10Z M594 115l10 6 10-6m-10 6v10' />
              <path d='M550 200h4m2-6v12m4-16v20m4-15v10m3-5h3' />
            </g>
          </svg>
          <div className='app-loading-core'>
            <svg viewBox='0 0 24 24' focusable='false'>
              <path d='m12 3 9 5-9 5-9-5 9-5Z' />
              <path d='m3 12 9 5 9-5M3 16l9 5 9-5' />
            </svg>
          </div>
        </div>
      </div>
    )
  }

  if (props.inline) {
    return (
      <span className={cn('inline-flex items-center gap-2', props.className)}>
        <Loader2 className={cn(iconSize, 'animate-spin')} />
        {props.message != null && (
          <span className='text-muted-foreground text-sm'>{props.message}</span>
        )}
      </span>
    )
  }

  return (
    <div
      className={cn(
        'flex min-h-[200px] flex-col items-center justify-center gap-3',
        props.className
      )}
    >
      <div className='animate-spin'>
        <Loader2 className={iconSize} />
      </div>
      <p className='text-muted-foreground text-sm'>
        {props.message ?? t('Loading...')}
      </p>
    </div>
  )
}
