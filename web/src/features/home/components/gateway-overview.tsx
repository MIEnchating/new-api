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
import { Layers3, PanelsTopLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { useSystemConfigStore } from '@/stores/system-config-store'

import type { HomeTemplate } from '../constants'
import { modelProviders } from '../model-providers'
import { gatewayRoutes } from './gateway-routes'

export function GatewayOverview(props: {
  template: Exclude<HomeTemplate, 'original'>
  selected: number
  preview: number | null
  onPreview: (index: number | null) => void
  onSelect: (index: number) => void
}) {
  const { t } = useTranslation()
  const { logo, systemName } = useSystemConfigStore((state) => state.config)
  const { template } = props
  const { hub, routes } = gatewayRoutes[template]
  const showLogo =
    template === 'atlas' || template === 'orbit' || template === 'prism'
  const showTitle = template === 'atlas' || template === 'aurora'
  const height = template === 'orbit' ? 128 : 440
  const position = (x: number, y: number) => ({
    left: `${x / 6}%`,
    top: `${(y / height) * 100}%`,
  })
  return (
    <figure className='gateway-overview' aria-label={t('Integration overview')}>
      <div className='gateway-routes'>
        {template === 'atlas' && (
          <div aria-hidden='true' className='gateway-orbit' />
        )}
        {template === 'aurora' && (
          <div className='gateway-client'>
            <PanelsTopLeft aria-hidden='true' />
            <span>{t('Your app')}</span>
          </div>
        )}
        <div className='gateway-chip' style={position(...hub)}>
          {template === 'studio' && (
            <img
              src='/images/home/lake.webp'
              alt=''
              className='size-full object-cover'
            />
          )}
          {template === 'aurora' && <Layers3 aria-hidden='true' />}
          {showLogo && (
            <Avatar aria-hidden='true'>
              <AvatarImage src={logo} alt='' className='object-contain' />
              <AvatarFallback className='bg-primary/10 text-primary'>
                <Layers3 className='size-3/5' />
              </AvatarFallback>
            </Avatar>
          )}
          <span
            className={
              showTitle ? 'max-w-full shrink-0 truncate px-1' : 'sr-only'
            }
            title={showTitle ? systemName : undefined}
          >
            {systemName}
          </span>
        </div>
        {modelProviders.map(({ name, Icon }, index) => {
          const [x, y, path] = routes[name]
          const d = `M${hub.join(' ')} ${path} ${x} ${y}`
          return (
            <div
              key={name}
              className='gateway-branch'
              data-active={(props.preview ?? props.selected) === index}
            >
              <svg
                aria-hidden='true'
                viewBox={`0 0 600 ${height}`}
                preserveAspectRatio='none'
              >
                <path d={d} />
                <path className='route-pulse' pathLength={100} d={d} />
              </svg>
              <Button
                variant='outline'
                className='gateway-destination'
                style={position(x, y)}
                aria-pressed={props.selected === index}
                onPointerEnter={(event) => {
                  if (event.pointerType === 'mouse') props.onPreview(index)
                }}
                onPointerLeave={() => props.onPreview(null)}
                onFocus={(event) => {
                  if (event.currentTarget.matches(':focus-visible')) {
                    props.onPreview(index)
                  }
                }}
                onBlur={() => props.onPreview(null)}
                onClick={() => props.onSelect(index)}
              >
                <Icon size={22} aria-hidden='true' />
                <span>{name}</span>
              </Button>
            </div>
          )
        })}
      </div>
      {template === 'atlas' && (
        <figcaption className='text-muted-foreground mt-4 flex flex-wrap items-center justify-center gap-x-3 text-center text-xs sm:text-sm'>
          <span>{t('Models, tools and workflows')}</span>
          <span
            className='bg-primary/40 size-1 rounded-full'
            aria-hidden='true'
          />
          <span>{t('Connected through one platform')}</span>
        </figcaption>
      )}
    </figure>
  )
}
