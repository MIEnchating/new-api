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
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { CircleHelp, Play, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Controller, useForm, useWatch, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { PageFooterPortal } from '@/components/layout/components/page-footer'
import { PasswordInput } from '@/components/password-input'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldGroup,
  FieldTitle,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { getUserGroups, getUserModels } from '@/features/playground/api'
import { getServerErrorMessage } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  modelDetectionEndpoint,
  modelDetectionSchema,
  type ModelDetectionInput,
} from './api'

type DetectionFieldProps<Name extends keyof ModelDetectionInput> = {
  name: Name
  label: string
  control: Control<ModelDetectionInput>
  disabled: boolean
}

type DetectionSelectName = 'endpoint' | 'group' | 'model'

function DetectionSelect(
  props: DetectionFieldProps<DetectionSelectName> & {
    options: { value: string; label: string }[]
    placeholder?: string
    onChange?: () => void
  }
) {
  return (
    <FormField
      control={props.control}
      name={props.name}
      render={({ field }) => (
        <FormItem className='min-w-0 gap-1.5'>
          <FormLabel className='text-xs'>{props.label}</FormLabel>
          <Select
            value={field.value || null}
            onValueChange={(value) => {
              field.onChange(value ?? '')
              props.onChange?.()
            }}
            disabled={props.disabled}
            items={props.options}
          >
            <FormControl>
              <SelectTrigger className='data-[size=default]:h-9'>
                <SelectValue
                  className='min-w-0'
                  placeholder={props.placeholder}
                />
              </SelectTrigger>
            </FormControl>
            <SelectContent
              align='start'
              alignItemWithTrigger={false}
              className='min-w-0'
            >
              <SelectGroup>
                {props.options.map((option) => (
                  <SelectItem value={option.value} key={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </FormItem>
      )}
    />
  )
}

function DetectionSwitch(
  props: DetectionFieldProps<
    'image' | 'tokenizer' | 'stream' | 'strict' | 'parallel'
  > & {
    description: string
    inverted?: boolean
  }
) {
  const { t } = useTranslation()
  const id = `detector-${props.name}`
  return (
    <Field
      orientation='horizontal'
      aria-label={props.label}
      className='bg-muted/40 has-[[data-slot=switch][data-checked]]:bg-primary/5 min-w-0 items-center justify-between gap-2 rounded-lg px-3 py-2 transition-colors'
    >
      <div className='flex min-w-0 items-center gap-0.5'>
        <FieldLabel htmlFor={id} className='text-sm leading-5 wrap-anywhere'>
          {props.label}
        </FieldLabel>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                className='text-muted-foreground size-6 shrink-0'
                aria-label={t('Help for {{label}}', { label: props.label })}
                aria-describedby={`${id}-help`}
              >
                <CircleHelp aria-hidden='true' />
              </Button>
            }
          />
          <TooltipContent id={`${id}-help`} role='tooltip' className='max-w-72'>
            {props.description}
          </TooltipContent>
        </Tooltip>
      </div>
      <Controller
        control={props.control}
        name={props.name}
        render={({ field }) => (
          <Switch
            id={id}
            className='shrink-0'
            aria-description={props.description}
            checked={props.inverted ? !field.value : field.value}
            onCheckedChange={(checked) =>
              field.onChange(props.inverted ? !checked : checked)
            }
            disabled={props.disabled}
          />
        )}
      />
    </Field>
  )
}

type DetectionFormProps = {
  onSubmit: (input: ModelDetectionInput) => Promise<void>
  onCancel: () => void
  onRefreshSamples: () => void
  samplesReady: boolean
  samplesLoading: boolean
  report: ReactNode
  tokenizerRetry?: {
    target: Pick<
      ModelDetectionInput,
      'model' | 'group' | 'api_url' | 'endpoint'
    >
    onSubmit: (input: ModelDetectionInput) => Promise<void>
  }
  samples: (retryTokenizer?: () => void) => ReactNode
}

export function DetectionForm(props: DetectionFormProps) {
  const { t } = useTranslation()
  const formId = useId()
  const form = useForm<ModelDetectionInput>({
    resolver: zodResolver(modelDetectionSchema),
    defaultValues: {
      endpoint: modelDetectionEndpoint,
      group: '',
      model: '',
      api_url: '',
      api_key: '',
      parallel: true,
      effort: 'medium',
      stream: true,
      image: false,
      tokenizer: false,
      strict: false,
    },
  })
  const [custom, setCustom] = useState(false)
  const [group, model, apiURL, apiKey, endpoint] = useWatch({
    control: form.control,
    name: ['group', 'model', 'api_url', 'api_key', 'endpoint'],
  })
  const busy = form.formState.isSubmitting
  const controlProps = { control: form.control, disabled: busy }
  const groups = useQuery({
    queryKey: ['playground-groups'],
    queryFn: getUserGroups,
    enabled: !custom,
  })
  const models = useQuery({
    queryKey: ['playground-models', group],
    queryFn: () => getUserModels(group),
    enabled: Boolean(group),
  })
  const address = apiURL.trim()
  const validAddress =
    /^https:\/\/[^/]/i.test(address) &&
    !/[?#@%\\\s]/.test(address) &&
    URL.canParse(address)
  const canReachModel = custom
    ? validAddress && Boolean(model.trim() && apiKey.trim())
    : Boolean(
        group && model && models.data?.some((option) => option.value === model)
      )
  const canSubmit = canReachModel && props.samplesReady
  const retry = props.tokenizerRetry
  const canRetry =
    canReachModel &&
    !busy &&
    retry?.target.group === group &&
    retry?.target.model === model.trim() &&
    retry?.target.endpoint === endpoint &&
    retry?.target.api_url === address
  const optionsError = custom ? null : (groups.error ?? models.error)
  const effort = (
    <Field className='min-w-0 gap-1.5 @lg/detection:col-span-2 @4xl/detection:col-span-1'>
      <FieldTitle id='detector-effort-label' className='text-xs leading-snug'>
        {t('Reasoning Effort')}
      </FieldTitle>
      <Controller
        control={form.control}
        name='effort'
        render={({ field }) => (
          <RadioGroup
            aria-labelledby='detector-effort-label'
            value={field.value}
            onValueChange={field.onChange}
            disabled={busy}
            className='bg-muted min-h-9 grid-cols-3 gap-1 rounded-lg p-1'
          >
            {[
              { value: 'low', label: t('Low') },
              { value: 'medium', label: t('Medium') },
              { value: 'high', label: t('High') },
            ].map(({ value, label }) => (
              <Label
                key={value}
                htmlFor={`detector-effort-${value}`}
                className={cn(
                  'text-muted-foreground hover:text-foreground has-focus-visible:ring-ring flex min-w-0 cursor-pointer justify-center rounded-md px-1 text-center text-sm leading-5 wrap-anywhere has-focus-visible:ring-2 has-[[data-disabled]]:cursor-not-allowed has-[[data-disabled]]:opacity-50',
                  field.value === value &&
                    'bg-popover text-primary shadow-sm ring-1 ring-border/50 dark:bg-primary/15'
                )}
              >
                <RadioGroupItem
                  id={`detector-effort-${value}`}
                  value={value}
                  className='sr-only absolute'
                />
                {label}
              </Label>
            ))}
          </RadioGroup>
        )}
      />
    </Field>
  )
  return (
    <Form {...form}>
      <form
        id={formId}
        className='@container/detection flex min-h-full min-w-0 flex-col gap-4'
        onSubmit={form.handleSubmit(async (input) => {
          if (canSubmit) await props.onSubmit(input)
        })}
      >
        <section
          aria-labelledby='detector-settings'
          className='space-y-3 border-b pb-4'
        >
          <Tabs
            value={custom ? 'custom' : 'site'}
            onValueChange={(value) => {
              if (busy || custom === (value === 'custom')) return
              form.setValue('group', '')
              form.setValue('model', '')
              form.setValue('api_url', '')
              form.setValue('api_key', '')
              form.setValue('endpoint', modelDetectionEndpoint)
              setCustom(value === 'custom')
            }}
            className='gap-3'
          >
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h2
                id='detector-settings'
                className='flex items-center gap-2 text-base font-semibold'
              >
                <SlidersHorizontal
                  className='text-primary size-4'
                  aria-hidden='true'
                />
                {t('Connection settings')}
              </h2>
              <TabsList aria-label={t('API address')}>
                <TabsTrigger disabled={busy} value='site'>
                  {t('Current site')}
                </TabsTrigger>
                <TabsTrigger disabled={busy} value='custom'>
                  {t('Custom address')}
                </TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value='site'>
              <FieldGroup className='grid items-end gap-x-4 gap-y-3 @lg/detection:grid-cols-2 @4xl/detection:grid-cols-3'>
                <DetectionSelect
                  {...controlProps}
                  name='group'
                  label={t('Group')}
                  placeholder={t('Select a group')}
                  options={groups.data ?? []}
                  disabled={busy || groups.isPending}
                  onChange={() => {
                    form.setValue('model', '')
                  }}
                />
                <DetectionSelect
                  {...controlProps}
                  name='model'
                  label={t('Model Name')}
                  placeholder={
                    group && models.isSuccess && models.data.length === 0
                      ? t('No model found.')
                      : t('Select Model')
                  }
                  options={models.data ?? []}
                  disabled={
                    busy || !group || models.isPending || !models.data?.length
                  }
                />

                {effort}
              </FieldGroup>
            </TabsContent>
            <TabsContent value='custom' className='space-y-2'>
              <FieldGroup className='grid items-end gap-x-4 gap-y-3 @lg/detection:grid-cols-2 @4xl/detection:grid-cols-3'>
                <Field className='min-w-0 gap-1.5 @4xl/detection:col-span-2'>
                  <FieldLabel className='text-xs' htmlFor='detector-address'>
                    {t('API address')}
                  </FieldLabel>
                  <Input
                    id='detector-address'
                    className='h-9'
                    type='url'
                    placeholder='https://api.example.com/v1'
                    maxLength={500}
                    autoComplete='off'
                    disabled={busy}
                    aria-invalid={Boolean(address && !validAddress)}
                    {...form.register('api_url', {
                      onChange: () => form.setValue('api_key', ''),
                    })}
                  />
                </Field>
                <DetectionSelect
                  {...controlProps}
                  name='endpoint'
                  label={t('API protocol')}
                  options={[
                    {
                      value: modelDetectionEndpoint,
                      label: t('OpenAI Chat Completions'),
                    },
                    {
                      value: '/v1/responses',
                      label: t('OpenAI Responses'),
                    },
                    {
                      value: '/v1/messages',
                      label: t('Anthropic Messages'),
                    },
                  ]}
                />
                <Field className='min-w-0 gap-1.5'>
                  <FieldLabel className='text-xs' htmlFor='detector-key'>
                    {t('API Key')}
                  </FieldLabel>
                  <PasswordInput
                    id='detector-key'
                    className='[&_input]:h-9 [&_input]:pe-9'
                    placeholder={t('Enter API Key')}
                    disabled={busy}
                    autoComplete='off'
                    maxLength={1024}
                    {...form.register('api_key')}
                  />
                </Field>
                <Field className='min-w-0 gap-1.5'>
                  <FieldLabel className='text-xs' htmlFor='detector-model'>
                    {t('Model Name')}
                  </FieldLabel>
                  <Input
                    id='detector-model'
                    className='h-9'
                    placeholder={t('Enter model name')}
                    disabled={busy}
                    maxLength={255}
                    {...form.register('model')}
                  />
                </Field>
                {effort}
              </FieldGroup>
              {address && !validAddress ? (
                <p role='alert' className='text-destructive text-xs'>
                  {t('Enter a public HTTPS API base URL.')}
                </p>
              ) : (
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Use the API key issued by the target site. The key is forwarded to that address and is not saved in detection history.'
                  )}
                </p>
              )}
            </TabsContent>
          </Tabs>
          {optionsError && (
            <Alert variant='destructive'>
              <AlertDescription>
                {getServerErrorMessage(
                  optionsError,
                  t('Failed to load detector options.')
                )}
              </AlertDescription>
            </Alert>
          )}
          <FieldSet className='gap-2'>
            <FieldLegend variant='label' className='mb-2 font-semibold'>
              {t('Sampling options')}
            </FieldLegend>
            <div className='grid gap-2 @xs/detection:grid-cols-2 @3xl/detection:grid-cols-3 @5xl/detection:grid-cols-5'>
              <DetectionSwitch
                {...controlProps}
                name='stream'
                label={t('Streaming output')}
                description={t(
                  'Receive the upstream response in chunks when on, or all at once when off.'
                )}
              />
              <DetectionSwitch
                {...controlProps}
                name='parallel'
                label={t('Parallel requests')}
                description={t(
                  'Send all three sample requests together when on, or one at a time when off.'
                )}
              />
              <DetectionSwitch
                {...controlProps}
                name='strict'
                label={t('Relaxed mode')}
                inverted
                description={t(
                  'When enabled, streaming stops at the target count and extra numbers are trimmed from non-streamed replies. When disabled, replies must end naturally.'
                )}
              />
              <DetectionSwitch
                {...controlProps}
                name='tokenizer'
                label={t('Tokenizer probe')}
                description={t(
                  'Send additional requests to identify the tokenizer.'
                )}
              />
              <DetectionSwitch
                {...controlProps}
                name='image'
                label={t('Image mode')}
                description={t(
                  'Send the challenge as a PNG. The model must accept images.'
                )}
              />
            </div>
          </FieldSet>
        </section>
        {props.report}
        {props.samples(
          retry && canRetry ? form.handleSubmit(retry.onSubmit) : undefined
        )}
      </form>
      <PageFooterPortal>
        <footer className='grid grid-cols-2 gap-2 sm:flex sm:justify-end'>
          <Button
            type='button'
            variant='outline'
            disabled={busy || props.samplesLoading}
            onClick={props.onRefreshSamples}
            className='h-auto min-h-9 min-w-0 whitespace-normal sm:min-w-32'
          >
            <RefreshCw data-icon='inline-start' aria-hidden='true' />
            {t('New sample prompts')}
          </Button>
          {busy ? (
            <Button
              type='button'
              variant='outline'
              onClick={props.onCancel}
              className='min-h-9'
            >
              {t('Cancel')}
            </Button>
          ) : (
            <Button
              type='submit'
              form={formId}
              disabled={!canSubmit}
              className='h-auto min-h-9 min-w-0 whitespace-normal sm:min-w-32'
            >
              <Play data-icon='inline-start' aria-hidden='true' />
              {t('Run detection')}
            </Button>
          )}
        </footer>
      </PageFooterPortal>
    </Form>
  )
}
