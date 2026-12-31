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

import { LoaderCircle, Paperclip, X } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import {
  MAX_REFERENCES,
  REFERENCE_TYPES,
  type MediaReference,
} from '../lib/media-reference'

export function ReferencePicker(props: {
  references: MediaReference[]
  reading: boolean
  disabled: boolean
  onAdd: (files: File[]) => void
  onRemove: (index: number) => void
  children: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const input = useRef<HTMLInputElement>(null)
  const disabled = props.disabled || props.reading
  return (
    <div className='text-muted-foreground grid min-w-0 gap-1.5 text-xs'>
      <div className='flex flex-wrap items-center justify-between gap-1.5'>
        <Input
          ref={input}
          type='file'
          className='hidden'
          aria-label={t('Upload files')}
          accept={REFERENCE_TYPES}
          multiple
          disabled={disabled || props.references.length >= MAX_REFERENCES}
          onChange={(event) => {
            const files = [...(event.currentTarget.files ?? [])]
            event.currentTarget.value = ''
            props.onAdd(files)
          }}
        />
        <Button
          variant='outline'
          type='button'
          size='xs'
          disabled={disabled || props.references.length >= MAX_REFERENCES}
          onClick={() => input.current?.click()}
          title={t('Add images or audio as references')}
        >
          {props.reading ? (
            <LoaderCircle className='motion-safe:animate-spin' aria-hidden />
          ) : (
            <Paperclip aria-hidden />
          )}
          {props.reading ? t('Processing...') : t('Add references')}
        </Button>
        {props.children}
      </div>
      {props.references.length > 0 && (
        <>
          <ul className='grid min-w-0 grid-cols-2 gap-1.5'>
            {props.references.map((ref, index) => (
              <li
                key={index}
                className='bg-muted/50 flex min-w-0 items-center gap-1.5 rounded-lg border p-1'
              >
                {ref.kind === 'audio' ? (
                  <svg
                    className='text-primary h-8 w-10 shrink-0'
                    viewBox='0 0 64 32'
                    aria-hidden
                  >
                    {ref.levels.map((value, i) => (
                      <path
                        key={i}
                        d={`M${2 * i + 1} ${15 - value * 0.14}v${2 + value * 0.28}`}
                        stroke='currentColor'
                      />
                    ))}
                  </svg>
                ) : (
                  <img
                    className='h-8 w-10 shrink-0 rounded object-contain'
                    src={ref.url}
                    alt=''
                  />
                )}
                <div className='min-w-0 flex-1'>
                  <p className='text-foreground truncate' title={ref.name}>
                    {ref.name}
                  </p>
                  {ref.kind === 'audio' && (
                    <span className='tabular-nums'>
                      {t('{{value}}s', {
                        value: formatNumber(ref.duration, locale),
                      })}
                    </span>
                  )}
                </div>
                <Button
                  type='button'
                  size='icon-xs'
                  variant='ghost'
                  disabled={disabled}
                  onClick={() => props.onRemove(index)}
                  aria-label={t('Remove {{value}}', { value: ref.name })}
                >
                  <X aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
          <p>
            {t(
              'The model receives compressed images and audio rhythm data. Images require a vision model.'
            )}
          </p>
        </>
      )}
    </div>
  )
}
