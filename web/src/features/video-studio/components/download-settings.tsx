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
import { Settings2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { useVideoPreview } from '../hooks/use-video-preview'
import {
  resolutions,
  outputSpec,
  type VideoSpec,
  type Resolution,
} from '../types'

export function DownloadSettings({
  player,
  spec,
}: {
  player: ReturnType<typeof useVideoPreview>
  spec: VideoSpec
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const fps = player.downloadSpec?.fps ?? spec.fps
  const sizes = (Object.keys(resolutions) as (keyof typeof resolutions)[]).map(
    (value) => {
      const { width, height } = outputSpec(spec, value)
      return {
        value: value as Resolution,
        original: width === spec.width && height === spec.height,
        label: `${value} · ${width} × ${height}`,
      }
    }
  )
  const native = sizes.find((item) => item.original)
  if (!native) {
    sizes.unshift({
      value: 'original',
      original: true,
      label: `${spec.width} × ${spec.height}`,
    })
  }
  const rates = [...new Set([24, 30, 60, spec.fps])]
    .sort((a, b) => a - b)
    .map((value) => ({
      value: String(value),
      label: t('{{fps}} fps', { fps: formatNumber(value, locale) }),
    }))
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type='button'
            variant='outline'
            size='icon-sm'
            aria-label={t('Download settings')}
            title={t('Download settings')}
          />
        }
      >
        <Settings2 aria-hidden />
      </PopoverTrigger>
      <PopoverContent align='end' className='w-64 gap-3 p-3'>
        <div className='grid gap-1.5'>
          <span className='text-muted-foreground text-xs'>
            {t('Resolution')}
          </span>
          <Select
            items={sizes}
            value={
              player.resolution === 'original'
                ? (native?.value ?? 'original')
                : player.resolution
            }
            onValueChange={(value) => {
              if (value) player.changeOutput(value, fps)
            }}
          >
            <SelectTrigger aria-label={t('Resolution')} className='w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {sizes.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='grid gap-1.5'>
          <span className='text-muted-foreground text-xs'>
            {t('Frame rate')}
          </span>
          <Select
            items={rates}
            value={String(fps)}
            onValueChange={(value) => {
              if (value) player.changeOutput(player.resolution, Number(value))
            }}
          >
            <SelectTrigger aria-label={t('Frame rate')} className='w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {rates.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </PopoverContent>
    </Popover>
  )
}
