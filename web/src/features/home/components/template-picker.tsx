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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingsSheet } from '@/components/config-drawer'
import { Button } from '@/components/ui/button'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'

import { isHomeTemplate, templates, type HomeTemplate } from '../constants'

export function TemplatePicker(props: {
  value: HomeTemplate
  saved: HomeTemplate
  onPreview: (template: HomeTemplate | null) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const update = useUpdateOption()
  const close = () => {
    setOpen(false)
    props.onPreview(null)
  }
  const titles = {
    original: t('New API original'),
    cobalt: t('preset.cobalt'),
    papaya: t('preset.papaya'),
    orbit: t('preset.orbit'),
    aurora: t('Aurora'),
    atlas: t('Model Hub'),
    studio: t('Creative studio'),
    prism: t('Prism'),
  }
  return (
    <SettingsSheet
      title={t('Homepage template')}
      triggerLabel={t('Homepage template')}
      description={t(
        'Preview a template here. Saving applies it to the homepage for all visitors.'
      )}
      overlayClassName='bg-black/5 supports-backdrop-filter:backdrop-blur-none'
      open={open}
      onOpenChange={(next) => {
        if (next) setOpen(true)
        else if (!update.isPending) close()
      }}
      footer={
        <>
          <Button variant='outline' disabled={update.isPending} onClick={close}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={props.value === props.saved || update.isPending}
            onClick={() =>
              update.mutate(
                {
                  key: 'general_setting.homepage_template',
                  value: props.value,
                },
                { onSuccess: close }
              )
            }
          >
            {t('Save changes')}
          </Button>
        </>
      }
    >
      <RadioGroup
        disabled={update.isPending}
        className='grid-cols-2 gap-3'
        aria-label={t('Templates')}
        value={props.value}
        onValueChange={(value) => {
          if (isHomeTemplate(value)) {
            props.onPreview(value)
          }
        }}
      >
        {templates.map((id) => (
          <label
            key={id}
            className='border-border hover:border-primary/60 has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-ring flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-lg border transition-colors has-focus-visible:ring-2'
          >
            <img
              src={`/images/home/templates/${id}.webp`}
              alt=''
              width={360}
              height={180}
              className='aspect-2/1 w-full object-cover'
            />
            <span className='flex flex-1 items-center justify-between gap-1 px-2.5 py-2 text-sm font-medium wrap-anywhere'>
              {titles[id]}
              <RadioGroupItem value={id} />
            </span>
          </label>
        ))}
      </RadioGroup>
    </SettingsSheet>
  )
}
