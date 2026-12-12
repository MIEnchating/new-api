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
import { ChevronDown, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { MultiSelect } from '@/components/multi-select'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Combobox } from '@/components/ui/combobox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

import {
  AGY_EFFORTS,
  type AgyModelOptions,
  type CodexModelOptions,
} from '../../lib/cc-switch'

type Props = { models: string[] } & (
  | {
      app: 'agy'
      options: Map<string, AgyModelOptions>
      onChange: (options: Map<string, AgyModelOptions>) => void
    }
  | {
      app: 'codex'
      options: Map<string, CodexModelOptions>
      onChange: (options: Map<string, CodexModelOptions>) => void
    }
)

export function CCSwitchModelOptions(props: Props) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState('')
  const id = props.models.includes(selected) ? selected : props.models[0]
  if (!id) return null
  return (
    <Collapsible className='contents'>
      <CollapsibleTrigger
        render={
          <Button
            variant='outline'
            size='sm'
            className='group aria-expanded:bg-muted w-fit'
          />
        }
      >
        <SlidersHorizontal />
        {t('Model options')}
        <ChevronDown className='group-aria-expanded:rotate-180' />
      </CollapsibleTrigger>
      <CollapsibleContent className='w-full min-w-0'>
        <div className='bg-muted/35 grid min-w-0 gap-x-4 gap-y-3 rounded-xl border p-3 sm:grid-cols-2 sm:p-4'>
          <Field className='min-w-0'>
            <FieldLabel htmlFor='cc-options-model'>{t('Model')}</FieldLabel>
            <Combobox
              id='cc-options-model'
              className='h-8'
              aria-label={t('Model')}
              value={id}
              options={props.models.map((value) => ({ label: value, value }))}
              emptyText={t('No models found')}
              onValueChange={(value) => {
                if (value) setSelected(value)
              }}
            />
          </Field>
          {props.app === 'agy' ? (
            <AntigravityOptions
              key={id}
              options={props.options.get(id) ?? {}}
              onChange={(options) =>
                props.onChange(new Map(props.options).set(id, options))
              }
            />
          ) : (
            <CodexOptions
              options={props.options.get(id) ?? {}}
              onChange={(options) =>
                props.onChange(new Map(props.options).set(id, options))
              }
            />
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

function CodexOptions({
  options,
  onChange,
}: {
  options: CodexModelOptions
  onChange: (options: CodexModelOptions) => void
}) {
  const { t } = useTranslation()
  const toolModes = [
    { value: '', label: t('Default') },
    { value: 'direct', label: t('Direct tool calls') },
    { value: 'code', label: 'Code Mode' },
  ]
  return (
    <>
      <Field>
        <FieldLabel htmlFor='cc-codex-tools'>{t('Tool mode')}</FieldLabel>
        <Select
          items={toolModes}
          value={options.toolMode ?? ''}
          onValueChange={(value) => {
            onChange({
              ...options,
              toolMode:
                value === 'direct' || value === 'code' ? value : undefined,
            })
          }}
        >
          <SelectTrigger id='cc-codex-tools' aria-label={t('Tool mode')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {toolModes.map(({ value, label }) => (
                <SelectItem value={value} key={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <Label className='min-h-7 cursor-pointer gap-2'>
        <Switch
          checked={options.fast ?? false}
          onCheckedChange={(fast) => onChange({ ...options, fast })}
        />
        Fast
      </Label>
      <Label className='min-h-7 cursor-pointer gap-2'>
        <Switch
          checked={options.lite ?? false}
          onCheckedChange={(lite) => onChange({ ...options, lite })}
        />
        Responses Lite
      </Label>
      <FieldDescription className='text-xs sm:col-span-2'>
        {t('Enable Lite only for compatible upstreams. Fast may cost more.')}
      </FieldDescription>
    </>
  )
}

function AntigravityOptions({
  options,
  onChange,
}: {
  options: AgyModelOptions
  onChange: (options: AgyModelOptions) => void
}) {
  const { t } = useTranslation()
  const variants = options.effortVariants ?? []
  const imageOptions = [
    { value: '', label: t('Default') },
    { value: 'true', label: t('Enabled') },
    { value: 'false', label: t('Disabled') },
  ]
  return (
    <>
      <Field>
        <FieldLabel htmlFor='cc-agy-display'>{t('Display name')}</FieldLabel>
        <Input
          id='cc-agy-display'
          value={options.displayName ?? ''}
          onChange={(event) =>
            onChange({
              ...options,
              displayName: event.target.value || undefined,
            })
          }
        />
      </Field>
      {(['maxTokens', 'maxOutputTokens'] as const).map((key) => (
        <Field key={key}>
          <FieldLabel htmlFor={`cc-agy-${key}`}>
            {key === 'maxTokens' ? t('Context window') : t('Max output')}
          </FieldLabel>
          <Input
            id={`cc-agy-${key}`}
            type='number'
            min={1}
            step={1}
            value={options[key] ?? ''}
            onChange={(event) =>
              onChange({
                ...options,
                [key]: event.target.value
                  ? Number(event.target.value)
                  : undefined,
              })
            }
          />
        </Field>
      ))}
      <Field className='min-w-0 sm:col-span-2'>
        <FieldLabel htmlFor='cc-agy-levels'>{t('Reasoning Effort')}</FieldLabel>
        <MultiSelect
          id='cc-agy-levels'
          options={AGY_EFFORTS.map((value) => ({ value, label: value }))}
          placeholder={t('Select reasoning levels')}
          selected={variants}
          onChange={(values) =>
            onChange({
              ...options,
              effortVariants: values.length ? values : undefined,
              defaultEffort: values.includes(options.defaultEffort ?? '')
                ? options.defaultEffort
                : undefined,
            })
          }
        />
      </Field>
      <Field>
        <FieldLabel htmlFor='cc-agy-default'>
          {t('Default reasoning effort')}
        </FieldLabel>
        <Select
          disabled={!variants.length}
          value={options.defaultEffort ?? ''}
          onValueChange={(value) =>
            onChange({ ...options, defaultEffort: value || undefined })
          }
        >
          <SelectTrigger
            id='cc-agy-default'
            aria-label={t('Default reasoning effort')}
          >
            <SelectValue>{options.defaultEffort || t('Default')}</SelectValue>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              <SelectItem value=''>{t('Default')}</SelectItem>
              {variants.map((value) => (
                <SelectItem value={value} key={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel htmlFor='cc-agy-images'>{t('Image input')}</FieldLabel>
        <Select
          items={imageOptions}
          value={String(options.supportsImages ?? '')}
          onValueChange={(value) => {
            onChange({
              ...options,
              supportsImages: value ? value === 'true' : undefined,
            })
          }}
        >
          <SelectTrigger id='cc-agy-images' aria-label={t('Image input')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {imageOptions.map(({ value, label }) => (
                <SelectItem value={value} key={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
    </>
  )
}
