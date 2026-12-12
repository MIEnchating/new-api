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
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  CircleHelp,
  Play,
  Plus,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react'
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Controller, useForm, useWatch, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldTitle,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useApiInfo } from '@/features/dashboard/hooks/use-status-data'
import { fetchTokenKey, getApiKeys } from '@/features/keys/api'
import { ApiKeysProvider } from '@/features/keys/components/api-keys-provider'
import { API_KEY_STATUS } from '@/features/keys/constants'
import { getUserGroups, getUserModels } from '@/features/playground/api'
import {
  createServerError,
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { modelDetectionSchema, type ModelDetectionInput } from './api'

const CreateKeyDialog = lazy(async () => {
  const { ApiKeysMutateDialog } =
    await import('@/features/keys/components/api-keys-mutate-dialog')
  return { default: ApiKeysMutateDialog }
})

type DetectionFieldProps<Name extends keyof ModelDetectionInput> = {
  name: Name
  label: string
  control: Control<ModelDetectionInput>
  disabled: boolean
}

type DetectionSelectName = 'api_url' | 'group' | 'model'

function DetectionSelect(
  props: DetectionFieldProps<DetectionSelectName> & {
    options: { value: string; label: string }[]
    placeholder?: string
    onChange?: () => void
  }
) {
  const id = `detector-${props.name}`
  const emptyOptionValue = '__detector_empty__'
  const hasEmptyOption = props.options.some((option) => option.value === '')
  const options = props.options.map((option) =>
    option.value === '' ? { ...option, value: emptyOptionValue } : option
  )

  return (
    <Field className='min-w-0 gap-1.5'>
      <FieldLabel htmlFor={id} className='text-xs'>
        {props.label}
      </FieldLabel>
      <Controller
        control={props.control}
        name={props.name}
        render={({ field }) => (
          <Select
            value={field.value || (hasEmptyOption ? emptyOptionValue : null)}
            onValueChange={(value) => {
              field.onChange(
                hasEmptyOption && value === emptyOptionValue
                  ? ''
                  : (value ?? '')
              )
              props.onChange?.()
            }}
            disabled={props.disabled}
            items={options}
          >
            <SelectTrigger id={id} className='data-[size=default]:h-9'>
              <SelectValue
                className='min-w-0'
                placeholder={props.placeholder}
              />
            </SelectTrigger>
            <SelectContent
              align='start'
              alignItemWithTrigger={false}
              className='min-w-0'
            >
              <SelectGroup>
                {options.map((option) => (
                  <SelectItem value={option.value} key={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}
      />
    </Field>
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
  userId: number
  onSubmit: (input: ModelDetectionInput) => Promise<void>
  onCancel: () => void
  onRefreshSamples: () => void
  samplesReady: boolean
  samplesLoading: boolean
  report: ReactNode
  tokenizerRetry?: {
    target: Pick<ModelDetectionInput, 'model' | 'group' | 'api_url'>
    onSubmit: (input: ModelDetectionInput) => Promise<void>
  }
  samples: (retryTokenizer?: () => void) => ReactNode
}

export function DetectionForm(props: DetectionFormProps) {
  const { t } = useTranslation()
  const form = useForm<ModelDetectionInput>({
    resolver: zodResolver(modelDetectionSchema),
    defaultValues: {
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
  const [creatingKey, setCreatingKey] = useState(false)
  const [selectedKeyId, setSelectedKeyId] = useState('')
  const cancelled = useRef(false)
  useEffect(
    () => () => {
      cancelled.current = true
    },
    []
  )
  const userGroup = useAuthStore((state) => state.auth.user?.group)
  const [group, model, apiURL] = useWatch({
    control: form.control,
    name: ['group', 'model', 'api_url'],
  })
  const { items: apiInfo } = useApiInfo()
  const addresses = new Map<string, string>()
  for (const item of apiInfo) {
    if (typeof item?.url !== 'string') continue
    const address = item.url.trim().replace(/\/+$/, '')
    if (!address.startsWith('https://') || addresses.has(address)) continue
    addresses.set(address, item.route ? `${item.route} · ${address}` : address)
  }
  const busy = form.formState.isSubmitting
  const controlProps = { control: form.control, disabled: busy }
  const groups = useQuery({
    queryKey: ['playground-groups'],
    queryFn: getUserGroups,
  })
  const models = useQuery({
    queryKey: ['playground-models', group],
    queryFn: () => getUserModels(group),
    enabled: Boolean(group),
  })
  const keys = useInfiniteQuery({
    queryKey: ['model-detection-api-keys', props.userId],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) =>
      requireServerSuccess(await getApiKeys({ p: pageParam, size: 100 })).data,
    getNextPageParam: (last, _pages, page) =>
      last && page * (last.page_size || 100) < last.total
        ? page + 1
        : undefined,
    enabled: Boolean(apiURL && group),
  })
  const keyOptions = (
    keys.data?.pages.flatMap((page) => page?.items ?? []) ?? []
  )
    .filter(
      (key) =>
        key.status === API_KEY_STATUS.ENABLED &&
        (key.expired_time === -1 || key.expired_time > Date.now() / 1000) &&
        !key.group_route_config &&
        (key.group || userGroup) === group
    )
    .map((key) => ({ value: String(key.id), label: key.name }))
  const selectedKey = keyOptions.find((key) => key.value === selectedKeyId)
  const canReachModel =
    Boolean(model && models.data?.some((option) => option.value === model)) &&
    (!apiURL || (addresses.has(apiURL) && Boolean(selectedKey)))
  const canSubmit = canReachModel && props.samplesReady
  const retry = props.tokenizerRetry
  const canRetry =
    canReachModel &&
    !busy &&
    retry?.target.group === group &&
    retry?.target.model === model &&
    retry?.target.api_url === apiURL
  const optionsError =
    groups.error ?? models.error ?? (apiURL ? keys.error : null)
  const keyError = form.formState.errors.root?.apiKey?.message

  async function submit(input: ModelDetectionInput) {
    if (!canSubmit) return
    await runWithSelectedKey(input, props.onSubmit)
  }

  async function runWithSelectedKey(
    input: ModelDetectionInput,
    onSubmit: DetectionFormProps['onSubmit']
  ) {
    if (!canReachModel) return
    cancelled.current = false
    form.clearErrors('root.apiKey')
    let apiKey = ''
    if (input.api_url && selectedKey) {
      try {
        const response = requireServerSuccess(
          await fetchTokenKey(Number(selectedKey.value))
        )
        if (!response.data?.key) {
          throw createServerError(response, t('Failed to load API key'))
        }
        apiKey = response.data.key.startsWith('sk-')
          ? response.data.key
          : `sk-${response.data.key}`
      } catch (error) {
        if (cancelled.current) return
        form.setError('root.apiKey', {
          message: getServerErrorMessage(error, t('Failed to load API key')),
        })
        return
      }
    }
    if (!cancelled.current) await onSubmit({ ...input, api_key: apiKey })
  }

  return (
    <>
      <form
        className='@container/detection flex min-h-0 min-w-0 flex-1 flex-col'
        onSubmit={form.handleSubmit(submit)}
      >
        <div className='min-h-0 flex-1 overflow-y-auto'>
          <div className='mx-auto w-full max-w-7xl space-y-4 px-4 py-2 sm:px-6 sm:pb-4'>
            <section
              aria-labelledby='detector-settings'
              className='space-y-3 border-b pb-4'
            >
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
              <FieldGroup
                className={cn(
                  'grid items-end gap-x-4 gap-y-3 @lg/detection:grid-cols-2',
                  apiURL
                    ? '@4xl/detection:grid-cols-[minmax(0,1.25fr)_minmax(0,0.8fr)_minmax(0,1fr)]'
                    : '@4xl/detection:grid-cols-[minmax(0,1.25fr)_minmax(0,0.8fr)_minmax(0,1.1fr)_minmax(0,1fr)]'
                )}
              >
                <DetectionSelect
                  {...controlProps}
                  name='api_url'
                  label={t('API address')}
                  placeholder={t('Current site')}
                  options={[
                    { value: '', label: t('Current site') },
                    ...Array.from(addresses, ([value, label]) => ({
                      value,
                      label,
                    })),
                  ]}
                  onChange={() => {
                    setSelectedKeyId('')
                    form.clearErrors('root.apiKey')
                  }}
                />
                <DetectionSelect
                  {...controlProps}
                  name='group'
                  label={t('Group')}
                  placeholder={t('Select a group')}
                  options={groups.data ?? []}
                  disabled={busy || groups.isPending}
                  onChange={() => {
                    form.setValue('model', '')
                    setSelectedKeyId('')
                    form.clearErrors('root.apiKey')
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
                {apiURL && (
                  <Field className='min-w-0 gap-1.5 @4xl/detection:col-span-2'>
                    <div className='flex min-w-0 flex-wrap items-center justify-between gap-x-2'>
                      <FieldLabel
                        htmlFor='detector-api-key'
                        className='text-xs'
                      >
                        {t('API Key')}
                      </FieldLabel>
                      <FieldDescription
                        id='detector-api-key-description'
                        className='text-xs'
                      >
                        {t('Use an active API key for the selected group.')}
                      </FieldDescription>
                    </div>
                    <div className='flex min-w-0 flex-wrap items-center gap-2'>
                      <Combobox
                        className='h-9 min-w-0 flex-[1_1_9rem]'
                        id='detector-api-key'
                        aria-describedby='detector-api-key-description'
                        value={selectedKey?.value ?? ''}
                        options={keyOptions}
                        placeholder={t('Select API Key')}
                        emptyText={t('No enabled API keys')}
                        onValueChange={(value) => {
                          setSelectedKeyId(value ?? '')
                          form.clearErrors('root.apiKey')
                        }}
                        disabled={busy || !group || keys.isPending}
                      />
                      <Button
                        type='button'
                        variant='outline'
                        aria-haspopup='dialog'
                        className='border-primary/25 bg-primary/5 text-primary hover:bg-primary/10 hover:text-primary h-9'
                        disabled={busy || !group}
                        onClick={() => setCreatingKey(true)}
                      >
                        <Plus data-icon='inline-start' aria-hidden='true' />
                        {t('Create API Key')}
                      </Button>
                      {keys.hasNextPage && (
                        <Button
                          type='button'
                          variant='link'
                          size='sm'
                          className='w-fit px-0'
                          disabled={busy || keys.isFetchingNextPage}
                          onClick={() => void keys.fetchNextPage()}
                        >
                          {t('Load more')}
                        </Button>
                      )}
                    </div>
                  </Field>
                )}
                <Field
                  className={cn(
                    'min-w-0 gap-1.5',
                    apiURL &&
                      '@lg/detection:col-span-2 @4xl/detection:col-span-1'
                  )}
                >
                  <FieldTitle
                    id='detector-effort-label'
                    className='text-xs leading-snug'
                  >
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
              </FieldGroup>
              {(optionsError || keyError) && (
                <Alert variant='destructive'>
                  <AlertDescription>
                    {keyError ||
                      getServerErrorMessage(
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
              retry && canRetry
                ? form.handleSubmit((input) =>
                    runWithSelectedKey(input, retry.onSubmit)
                  )
                : undefined
            )}
          </div>
        </div>
        <footer className='bg-card shrink-0 border-t'>
          <div className='mx-auto grid w-full max-w-7xl grid-cols-2 gap-2 px-4 py-2 sm:flex sm:justify-end sm:px-6'>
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
                onClick={() => {
                  cancelled.current = true
                  props.onCancel()
                }}
                className='min-h-9'
              >
                {t('Cancel')}
              </Button>
            ) : (
              <Button
                type='submit'
                disabled={!canSubmit}
                className='h-auto min-h-9 min-w-0 whitespace-normal sm:min-w-32'
              >
                <Play data-icon='inline-start' aria-hidden='true' />
                {t('Run detection')}
              </Button>
            )}
          </div>
        </footer>
      </form>
      {creatingKey && (
        <Suspense fallback={null}>
          <ApiKeysProvider>
            <CreateKeyDialog
              open
              initialGroup={group}
              onOpenChange={setCreatingKey}
              onCreateSuccess={() => void keys.refetch()}
            />
          </ApiKeysProvider>
        </Suspense>
      )}
    </>
  )
}
