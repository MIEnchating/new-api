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
import { Add01Icon, Cancel01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookOpen,
  Clock3,
  History,
  Play,
  Settings2,
  Trash2,
} from 'lucide-react'
import { Reorder } from 'motion/react'
import { useState } from 'react'
import { Controller, useFieldArray, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { MultiSelect } from '@/components/multi-select'
import { TimePicker } from '@/components/time-picker'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { TitledCard } from '@/components/ui/titled-card'
import {
  getIntelligenceMonitor,
  intelligenceConfigSchema,
  intelligenceQueryKey,
  runIntelligenceTest,
  saveIntelligenceConfig,
  type IntelligenceConfig,
  type IntelligenceMonitorData,
} from '@/features/status-monitor/intelligence-api'
import {
  getIntelligenceEndpointOptions,
  getIntelligenceQuestionName,
} from '@/features/status-monitor/intelligence-labels'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  SettingsControlGroup,
  SettingsForm,
  SettingsSwitchField,
} from '../components/settings-form-layout'
import {
  SettingsPageActionsPortal,
  SettingsPageFormActions,
} from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { IntelligenceGroupCard } from './intelligence-group-card'
import { IntelligenceHistory } from './intelligence-history'

export function IntelligenceSettingsSection() {
  const query = useQuery({
    queryKey: intelligenceQueryKey,
    queryFn: getIntelligenceMonitor,
    refetchInterval: (query) =>
      query.state.data?.history.some(
        (task) => task.status === 'pending' || task.status === 'running'
      )
        ? 3000
        : 30000,
    meta: { errorToast: false },
  })
  if (query.isPending) return <LoadingState />
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />
  return <IntelligenceSettings data={query.data} />
}

function intelligenceFormValues(
  config: IntelligenceConfig
): IntelligenceConfig {
  const allQuestionIndexes = config.questions.map((_, index) => index)
  return {
    ...config,
    groups: config.groups.map((group) => ({
      ...group,
      mode: group.mode ?? 'local',
      benchmark: group.benchmark ?? 'candy',
      local_fallback: group.local_fallback ?? false,
      models: group.models?.length
        ? group.models
        : group.model
          ? [group.model]
          : [],
      reasoning_effort: group.reasoning_effort || 'low',
      question_indexes: group.question_indexes ?? [...allQuestionIndexes],
    })),
  }
}

export function IntelligenceSettings(props: { data: IntelligenceMonitorData }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [activeTab, setActiveTab] = useState<
    'settings' | 'questions' | 'history'
  >('settings')
  const [removeTarget, setRemoveTarget] = useState<{
    type: 'group' | 'question'
    id: string
  } | null>(null)
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({})
  const queryClient = useQueryClient()
  const endpoints = getIntelligenceEndpointOptions(t)
  const benchmarks = [
    { value: 'candy', label: t('Candy test') },
    { value: 'pelican', label: t('Pelican test') },
    { value: 'creative', label: t('Creative test') },
  ]
  const reasoningOptions = [
    { value: 'low', label: t('Low') },
    { value: 'medium', label: t('Medium') },
    { value: 'high', label: t('High') },
  ]
  const groupOptions = (
    props.data.group_order ?? Object.keys(props.data.catalog).sort()
  ).map((value) => ({ value, label: value }))
  const form = useForm<IntelligenceConfig>({
    resolver: zodResolver(intelligenceConfigSchema),
    defaultValues: intelligenceFormValues(props.data.config),
  })
  const questions = useFieldArray({ control: form.control, name: 'questions' })
  const groups = useFieldArray({ control: form.control, name: 'groups' })
  const groupIds = groups.fields.map((entry) => entry.id)
  const selectedGroups = form.watch('groups')
  const selectedQuestions = form.watch('questions')
  const questionOptions = selectedQuestions.map((question, index) => ({
    value: String(index),
    label:
      getIntelligenceQuestionName(question.name, t) ||
      t('Question {{number}}', { number: index + 1 }),
  }))
  const save = useMutation({
    mutationFn: saveIntelligenceConfig,
    onSuccess: (config) => {
      form.reset(intelligenceFormValues(config))
      toast.success(t('Saved successfully'))
      void queryClient.invalidateQueries({
        queryKey: ['status-monitor', 'intelligence'],
      })
    },
  })
  const run = useMutation({
    mutationFn: runIntelligenceTest,
    onSuccess: () => {
      toast.success(t('Intelligence test queued'))
      void queryClient.invalidateQueries({
        queryKey: ['status-monitor', 'intelligence'],
      })
    },
  })
  const pending = save.isPending || run.isPending
  const onSubmit = form.handleSubmit(
    (config) =>
      save.mutate({
        ...config,
        groups: config.groups.map((group) => ({
          ...group,
          reasoning_effort: group.reasoning_effort || 'low',
        })),
      }),
    (errors) => {
      setCollapsedGroups({})
      setActiveTab(errors.questions ? 'questions' : 'settings')
    }
  )

  return (
    <SettingsSection title={t('Intelligence testing')}>
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (
            value === 'settings' ||
            value === 'questions' ||
            value === 'history'
          ) {
            setActiveTab(value)
          }
        }}
        className='min-w-0 gap-4'
      >
        <TabsList
          aria-label={t('Intelligence testing')}
          className='min-h-9 max-w-full flex-wrap group-data-horizontal/tabs:h-auto'
        >
          <TabsTrigger value='settings' className='h-8 gap-1.5 px-2 sm:px-3'>
            <Settings2 aria-hidden='true' className='hidden sm:block' />
            {t('Settings')}
          </TabsTrigger>
          <TabsTrigger value='questions' className='h-8 gap-1.5 px-2 sm:px-3'>
            <BookOpen aria-hidden='true' className='hidden sm:block' />
            {t('Question bank')}
          </TabsTrigger>
          <TabsTrigger value='history' className='h-8 gap-1.5 px-2 sm:px-3'>
            <History aria-hidden='true' className='hidden sm:block' />
            {t('Intelligence test history')}
          </TabsTrigger>
        </TabsList>
        <SettingsForm
          onSubmit={onSubmit}
          hidden={activeTab === 'history'}
          className='@container gap-y-4'
        >
          {activeTab !== 'history' && (
            <>
              <SettingsPageFormActions
                onSave={onSubmit}
                saveLabel='Save'
                isSaving={save.isPending}
                isSaveDisabled={pending}
              />
              <SettingsPageActionsPortal>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => run.mutate(undefined)}
                  disabled={
                    pending ||
                    form.formState.isDirty ||
                    !selectedGroups.every(
                      (group) => group.models?.length || group.model
                    )
                  }
                >
                  <Play aria-hidden='true' />
                  {t('Run all groups')}
                </Button>
              </SettingsPageActionsPortal>
            </>
          )}
          <TabsContent
            value='settings'
            keepMounted
            className='min-w-0 space-y-4'
          >
            <section aria-label={t('Test groups')} className='min-w-0'>
              <div className='mb-3 flex flex-wrap items-center justify-between gap-3'>
                <div className='flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1'>
                  <h3 className='text-base font-semibold'>
                    {t('Test groups')}
                  </h3>
                  <FieldDescription className='text-xs'>
                    {t(
                      'Model requests from intelligence tests may incur charges.'
                    )}
                  </FieldDescription>
                </div>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-7 text-xs'
                  disabled={pending || groups.fields.length >= 50}
                  onClick={() =>
                    groups.append({
                      group: '',
                      model: '',
                      models: [],
                      endpoint: 'openai-response',
                      mode: 'local',
                      enabled: false,
                      times: ['09:00'],
                      question_indexes: selectedQuestions.map(
                        (_, index) => index
                      ),
                    })
                  }
                >
                  <HugeiconsIcon
                    icon={Add01Icon}
                    strokeWidth={2}
                    data-icon='inline-start'
                    aria-hidden='true'
                  />
                  {t('Add test group')}
                </Button>
              </div>
              <Reorder.Group
                axis='xy'
                values={groupIds}
                onReorder={(next) => {
                  if (pending) return
                  const first = groupIds.findIndex(
                    (id, index) => id !== next[index]
                  )
                  if (first < 0) return
                  let last = groupIds.length - 1
                  while (groupIds[last] === next[last]) last--
                  // Motion moves one item at a time. Keep the form field IDs
                  // and mounted editors intact by moving that field in place.
                  if (groupIds[last] === next[first]) groups.move(last, first)
                  else groups.move(first, last)
                }}
                className={cn(
                  'grid min-w-0 items-start gap-4',
                  groups.fields.length > 1 && '@min-[70rem]:grid-cols-2'
                )}
              >
                {groups.fields.map((entry, index) => (
                  <IntelligenceGroupCard
                    key={entry.id}
                    id={entry.id}
                    label={selectedGroups[index].group || t('Model Group')}
                    schedule={
                      selectedGroups[index].enabled
                        ? selectedGroups[index].times
                        : []
                    }
                    title={
                      selectedGroups[index].group ||
                      t('Test group {{number}}', { number: index + 1 })
                    }
                    index={index}
                    count={groups.fields.length}
                    open={!collapsedGroups[entry.id]}
                    onOpenChange={(open) =>
                      setCollapsedGroups((current) => ({
                        ...current,
                        [entry.id]: !open,
                      }))
                    }
                    pending={pending}
                    runDisabled={
                      pending ||
                      form.formState.isDirty ||
                      !selectedGroups[index].group ||
                      (selectedGroups[index].mode !== 'external' &&
                        selectedGroups[index].question_indexes?.length === 0) ||
                      !(
                        selectedGroups[index].models?.length ||
                        selectedGroups[index].model
                      )
                    }
                    onRun={() => run.mutate(selectedGroups[index].group)}
                    onRemove={() =>
                      setRemoveTarget({ type: 'group', id: entry.id })
                    }
                    onMove={(direction) =>
                      groups.move(index, index + (direction === 'up' ? -1 : 1))
                    }
                  >
                    <div className='grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 @min-[28rem]:grid-cols-2 @min-[54rem]:grid-cols-3'>
                      <Field>
                        <FieldLabel htmlFor={`intelligence-mode-${entry.id}`}>
                          {t('Intelligence test source')}
                        </FieldLabel>
                        <Controller
                          name={`groups.${index}.mode`}
                          control={form.control}
                          render={({ field }) => (
                            <Select
                              value={field.value ?? 'local'}
                              items={[
                                {
                                  value: 'local',
                                  label: t('Local question bank'),
                                },
                                {
                                  value: 'external',
                                  label: t('Manxue AI'),
                                },
                              ]}
                              onValueChange={(value) =>
                                value !== null && field.onChange(value)
                              }
                              disabled={pending}
                            >
                              <SelectTrigger
                                id={`intelligence-mode-${entry.id}`}
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent alignItemWithTrigger={false}>
                                <SelectItem value='local'>
                                  {t('Local question bank')}
                                </SelectItem>
                                <SelectItem value='external'>
                                  {t('Manxue AI')}
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </Field>
                      <Field
                        className='min-w-0'
                        data-invalid={Boolean(
                          form.formState.errors.groups?.[index]?.group
                        )}
                      >
                        <FieldLabel htmlFor={`intelligence-group-${entry.id}`}>
                          {t('Model Group')}
                        </FieldLabel>
                        <Select
                          value={selectedGroups[index].group || null}
                          items={groupOptions}
                          onValueChange={(value) => {
                            if (value === null) return
                            form.setValue(`groups.${index}.group`, value, {
                              shouldDirty: true,
                            })
                            form.setValue(`groups.${index}.models`, [], {
                              shouldDirty: true,
                            })
                            form.setValue(`groups.${index}.model`, '', {
                              shouldDirty: true,
                            })
                          }}
                          disabled={pending}
                        >
                          <SelectTrigger id={`intelligence-group-${entry.id}`}>
                            <SelectValue placeholder={t('Select group')} />
                          </SelectTrigger>
                          <SelectContent alignItemWithTrigger={false}>
                            {groupOptions.map((option) => (
                              <SelectItem
                                key={option.value}
                                value={option.value}
                              >
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FieldError>
                          {form.formState.errors.groups?.[index]?.group &&
                            t(
                              form.formState.errors.groups[index].group
                                ?.message ??
                                'Each intelligence test group must be unique'
                            )}
                        </FieldError>
                      </Field>
                      <Field
                        className='min-w-0'
                        data-invalid={Boolean(
                          form.formState.errors.groups?.[index]?.models
                        )}
                      >
                        <FieldLabel htmlFor={`intelligence-models-${entry.id}`}>
                          {t('Models')}
                        </FieldLabel>
                        <Controller
                          name={`groups.${index}.models`}
                          control={form.control}
                          render={({ field }) => (
                            <MultiSelect
                              id={`intelligence-models-${entry.id}`}
                              className='@container/models h-8 flex-nowrap [&_[data-slot=combobox-chip]]:min-w-0'
                              options={(
                                props.data.catalog[
                                  selectedGroups[index].group
                                ] ?? []
                              ).map((value) => ({ value, label: value }))}
                              selected={field.value ?? []}
                              onChange={(values) => {
                                field.onChange(values)
                                form.setValue(`groups.${index}.model`, '', {
                                  shouldDirty: true,
                                })
                              }}
                              placeholder={t('Select models')}
                              emptyText={t('No models found')}
                              renderSelectedSummary={
                                (field.value?.length ?? 0) > 1
                                  ? ([first, ...rest]) => (
                                      <span className='flex min-w-0 items-center gap-1.5'>
                                        <span
                                          className='truncate'
                                          title={first}
                                        >
                                          {first}
                                        </span>
                                        {rest.length === 1 && (
                                          <span
                                            className='hidden truncate @min-[20rem]/models:inline'
                                            title={rest[0]}
                                          >
                                            · {rest[0]}
                                          </span>
                                        )}
                                        <span
                                          className={cn(
                                            'shrink-0',
                                            rest.length === 1 &&
                                              '@min-[20rem]/models:hidden'
                                          )}
                                        >
                                          {t('+{{count}} more', {
                                            count: rest.length,
                                          })}
                                        </span>
                                      </span>
                                    )
                                  : undefined
                              }
                              disabled={pending || !selectedGroups[index].group}
                            />
                          )}
                        />
                        <FieldError>
                          {form.formState.errors.groups?.[index]?.models &&
                            t(
                              form.formState.errors.groups[index].models
                                ?.message ??
                                'Select between 1 and 50 models for intelligence testing'
                            )}
                        </FieldError>
                      </Field>
                      <Field className='min-w-0'>
                        <FieldLabel
                          htmlFor={`intelligence-endpoint-${entry.id}`}
                        >
                          {t('API Endpoint')}
                        </FieldLabel>
                        <Controller
                          name={`groups.${index}.endpoint`}
                          control={form.control}
                          render={({ field }) => (
                            <Select
                              name={field.name}
                              value={
                                selectedGroups[index].mode === 'external' &&
                                !selectedGroups[index].local_fallback
                                  ? 'openai-response'
                                  : field.value
                              }
                              items={endpoints}
                              onValueChange={(value) =>
                                value !== null && field.onChange(value)
                              }
                              disabled={
                                pending ||
                                (selectedGroups[index].mode === 'external' &&
                                  !selectedGroups[index].local_fallback)
                              }
                            >
                              <SelectTrigger
                                className='py-1.5 data-[size=default]:h-auto data-[size=default]:min-h-8'
                                id={`intelligence-endpoint-${entry.id}`}
                                ref={field.ref}
                                onBlur={field.onBlur}
                                aria-invalid={Boolean(
                                  form.formState.errors.groups?.[index]
                                    ?.endpoint
                                )}
                              >
                                <SelectValue className='line-clamp-none! block! min-w-0 wrap-anywhere whitespace-normal' />
                              </SelectTrigger>
                              <SelectContent
                                align='start'
                                alignItemWithTrigger={false}
                                className='w-max max-w-(--available-width) min-w-[min(var(--anchor-width),var(--available-width))]'
                              >
                                {endpoints.map((endpoint) => (
                                  <SelectItem
                                    key={endpoint.value}
                                    value={endpoint.value}
                                    className='*:data-[slot=select-item-text]:min-w-0 *:data-[slot=select-item-text]:wrap-anywhere *:data-[slot=select-item-text]:whitespace-normal'
                                  >
                                    {endpoint.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </Field>
                      {selectedGroups[index].mode === 'external' && (
                        <Field key='benchmark'>
                          <FieldLabel
                            htmlFor={`external-benchmark-${entry.id}`}
                          >
                            {t('External test type')}
                          </FieldLabel>
                          <Controller
                            name={`groups.${index}.benchmark`}
                            control={form.control}
                            render={({ field }) => (
                              <Select
                                value={field.value ?? 'candy'}
                                items={benchmarks}
                                onValueChange={(value) =>
                                  value !== null && field.onChange(value)
                                }
                                disabled={pending}
                              >
                                <SelectTrigger
                                  id={`external-benchmark-${entry.id}`}
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent alignItemWithTrigger={false}>
                                  {benchmarks.map(({ value, label }) => (
                                    <SelectItem key={value} value={value}>
                                      {label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          />
                        </Field>
                      )}
                      <Field className='min-w-0'>
                        <FieldLabel
                          htmlFor={`intelligence-reasoning-${entry.id}`}
                        >
                          {t('Reasoning Effort')}
                        </FieldLabel>
                        <Controller
                          name={`groups.${index}.reasoning_effort`}
                          control={form.control}
                          render={({ field }) => (
                            <Select
                              value={field.value || 'low'}
                              items={reasoningOptions}
                              onValueChange={(value) =>
                                value !== null && field.onChange(value)
                              }
                              disabled={pending}
                            >
                              <SelectTrigger
                                id={`intelligence-reasoning-${entry.id}`}
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent alignItemWithTrigger={false}>
                                {reasoningOptions.map((option) => (
                                  <SelectItem
                                    key={option.value}
                                    value={option.value}
                                  >
                                    {option.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </Field>
                      {selectedGroups[index].mode === 'external' && (
                        <Controller
                          name={`groups.${index}.local_fallback`}
                          control={form.control}
                          render={({ field }) => (
                            <SettingsSwitchField
                              className={cn(
                                'col-span-full border-t pt-3 pb-0',
                                selectedGroups[index].local_fallback &&
                                  '@min-[54rem]:col-span-2'
                              )}
                              controlId={`intelligence-fallback-${entry.id}`}
                              label={t(
                                'Fall back to local question bank on failure'
                              )}
                              description={t(
                                'After external retries fail, use the first selected local question. If none is selected, use the first question in the bank.'
                              )}
                              checked={field.value ?? false}
                              onCheckedChange={field.onChange}
                              disabled={pending}
                            />
                          )}
                        />
                      )}
                      {(selectedGroups[index].mode !== 'external' ||
                        selectedGroups[index].local_fallback) && (
                        <Field
                          key='questions'
                          data-invalid={Boolean(
                            form.formState.errors.groups?.[index]
                              ?.question_indexes
                          )}
                        >
                          <FieldLabel
                            htmlFor={`intelligence-questions-${entry.id}`}
                          >
                            {t('Test questions')}
                          </FieldLabel>
                          <Controller
                            name={`groups.${index}.question_indexes`}
                            control={form.control}
                            render={({ field }) => (
                              <MultiSelect
                                id={`intelligence-questions-${entry.id}`}
                                placeholder={t('Test questions')}
                                options={questionOptions}
                                selected={
                                  field.value?.map(String) ??
                                  questionOptions.map(({ value }) => value)
                                }
                                onChange={(values) =>
                                  form.setValue(
                                    field.name,
                                    values.map(Number).sort((a, b) => a - b),
                                    {
                                      shouldDirty: true,
                                      shouldValidate: true,
                                    }
                                  )
                                }
                                renderSelectedSummary={([first, ...rest]) => (
                                  <span className='flex min-w-0 items-center gap-1.5'>
                                    <span className='truncate font-sans'>
                                      {questionOptions[Number(first)]?.label ??
                                        t('Test questions')}
                                    </span>
                                    {rest.length > 0 && (
                                      <span className='shrink-0'>
                                        {t('+{{count}} more', {
                                          count: rest.length,
                                        })}
                                      </span>
                                    )}
                                  </span>
                                )}
                                disabled={pending}
                              />
                            )}
                          />
                          <FieldError>
                            {form.formState.errors.groups?.[index]
                              ?.question_indexes &&
                              t(
                                'Select at least one valid, unique question for each group'
                              )}
                          </FieldError>
                        </Field>
                      )}
                    </div>
                    <SettingsControlGroup className='bg-muted/40 flex flex-col gap-3 space-y-0 rounded-lg border-0 px-3 py-3 @min-[50rem]:flex-row @min-[50rem]:items-center @min-[50rem]:gap-5'>
                      <Controller
                        name={`groups.${index}.enabled`}
                        control={form.control}
                        render={({ field }) => (
                          <SettingsSwitchField
                            controlId={`intelligence-schedule-${entry.id}`}
                            label={
                              <>
                                <Clock3
                                  className='text-primary size-4 shrink-0'
                                  aria-hidden='true'
                                />
                                {t('Scheduled intelligence testing')}
                              </>
                            }
                            className='shrink-0 py-0 @min-[50rem]:justify-start'
                            checked={field.value}
                            onCheckedChange={field.onChange}
                            disabled={pending}
                          />
                        )}
                      />
                      {selectedGroups[index].enabled && (
                        <Controller
                          name={`groups.${index}.times`}
                          control={form.control}
                          render={({ field }) => (
                            <Field
                              className='min-w-0 border-t pt-3 @min-[50rem]:flex-1 @min-[50rem]:flex-row @min-[50rem]:flex-wrap @min-[50rem]:items-center @min-[50rem]:gap-x-4 @min-[50rem]:border-t-0 @min-[50rem]:border-l @min-[50rem]:pt-0 @min-[50rem]:pl-5'
                              data-invalid={Boolean(
                                form.formState.errors.groups?.[index]?.times
                              )}
                            >
                              <FieldLabel className='text-muted-foreground w-auto! text-xs'>
                                {t('Daily execution times (Beijing time)')}
                              </FieldLabel>
                              <div className='flex min-w-0 flex-wrap items-center gap-2 @min-[50rem]:w-auto!'>
                                {field.value.map((time, timeIndex) => (
                                  <div
                                    key={timeIndex}
                                    className='bg-background flex items-center rounded-lg border p-0.5'
                                  >
                                    <TimePicker
                                      value={time}
                                      showIcon={false}
                                      className='w-28 border-transparent bg-transparent px-2 shadow-none'
                                      aria-label={t(
                                        'Execution time {{number}}',
                                        {
                                          number: timeIndex + 1,
                                        }
                                      )}
                                      disabled={pending}
                                      onChange={(value) =>
                                        field.onChange(
                                          field.value.map((current, i) =>
                                            i === timeIndex ? value : current
                                          )
                                        )
                                      }
                                    />
                                    <Button
                                      type='button'
                                      variant='ghost'
                                      size='icon-sm'
                                      aria-label={t('Remove time')}
                                      title={t('Remove time')}
                                      disabled={pending}
                                      onClick={() =>
                                        field.onChange(
                                          field.value.filter(
                                            (_, i) => i !== timeIndex
                                          )
                                        )
                                      }
                                    >
                                      <HugeiconsIcon
                                        icon={Cancel01Icon}
                                        strokeWidth={2}
                                        aria-hidden='true'
                                      />
                                    </Button>
                                  </div>
                                ))}
                                <Button
                                  type='button'
                                  variant='outline'
                                  size='sm'
                                  disabled={pending || field.value.length >= 24}
                                  onClick={() =>
                                    field.onChange([...field.value, '09:00'])
                                  }
                                >
                                  <HugeiconsIcon
                                    icon={Add01Icon}
                                    strokeWidth={2}
                                    data-icon='inline-start'
                                    aria-hidden='true'
                                  />
                                  {t('Add time')}
                                </Button>
                              </div>
                              <FieldError>
                                {form.formState.errors.groups?.[index]?.times &&
                                  t(
                                    form.formState.errors.groups[index].times
                                      ?.message ??
                                      'Execution times must be unique and use HH:mm'
                                  )}
                              </FieldError>
                            </Field>
                          )}
                        />
                      )}
                    </SettingsControlGroup>
                  </IntelligenceGroupCard>
                ))}
              </Reorder.Group>

              <FieldDescription className='mt-3 text-xs leading-relaxed'>
                {t('Missed schedules are skipped while the server is offline.')}
              </FieldDescription>
            </section>
          </TabsContent>
          <TabsContent
            value='questions'
            keepMounted
            className='min-w-0 space-y-4'
          >
            <section aria-label={t('Question bank')} className='min-w-0'>
              <div className='mb-3 flex flex-wrap items-center justify-between gap-3'>
                <div className='flex items-center gap-2'>
                  <h3 className='text-base font-semibold'>
                    {t('Question bank')}
                  </h3>
                  <Badge variant='secondary' className='tabular-nums'>
                    {formatNumber(questions.fields.length, locale)} / 5
                  </Badge>
                </div>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-7 text-xs'
                  disabled={pending || questions.fields.length >= 5}
                  onClick={() => questions.append({ name: '', prompt: '' })}
                >
                  <HugeiconsIcon
                    icon={Add01Icon}
                    strokeWidth={2}
                    data-icon='inline-start'
                    aria-hidden='true'
                  />
                  {t('Add question')}
                </Button>
              </div>
              <div
                className={cn(
                  'grid min-w-0 grid-cols-1 items-start gap-4',
                  questions.fields.length > 1 && '@min-[54rem]:grid-cols-2'
                )}
              >
                {questions.fields.map((question, index) => {
                  const title = t('Question {{number}}', {
                    number: formatNumber(index + 1, locale),
                  })
                  const bytes = new TextEncoder().encode(
                    selectedQuestions[index]?.prompt.trim()
                  ).length
                  const errors = form.formState.errors.questions?.[index]
                  return (
                    <div
                      role='group'
                      aria-label={title}
                      className='min-w-0'
                      key={question.id}
                    >
                      <TitledCard
                        title={
                          <span className='flex items-center gap-2'>
                            <BookOpen
                              className='text-primary size-4'
                              aria-hidden='true'
                            />
                            {title}
                          </span>
                        }
                        action={
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            className='text-muted-foreground hover:text-destructive'
                            aria-label={t('Remove question')}
                            title={t('Remove question')}
                            disabled={pending || questions.fields.length === 1}
                            onClick={() =>
                              setRemoveTarget({
                                type: 'question',
                                id: question.id,
                              })
                            }
                          >
                            <Trash2 aria-hidden='true' />
                          </Button>
                        }
                        className='min-w-0 rounded-lg border shadow-none ring-0'
                        headerClassName='bg-muted/40 px-3 py-2! sm:px-4 sm:py-2! [&>div]:flex-row [&>div]:items-center [&>div]:justify-between [&>div>div:last-child]:w-auto'
                        titleClassName='text-sm font-semibold tracking-normal sm:text-sm'
                        contentClassName='flex min-w-0 flex-col gap-3 p-3 sm:p-4'
                        disableHoverEffect
                      >
                        <Field data-invalid={Boolean(errors?.name)}>
                          <FieldLabel htmlFor={`question-name-${question.id}`}>
                            {t('Question name')}
                          </FieldLabel>
                          <Controller
                            name={`questions.${index}.name`}
                            control={form.control}
                            render={({ field }) => (
                              <Input
                                {...field}
                                id={`question-name-${question.id}`}
                                aria-invalid={Boolean(errors?.name)}
                                value={getIntelligenceQuestionName(
                                  field.value,
                                  t
                                )}
                                disabled={pending}
                                maxLength={120}
                              />
                            )}
                          />
                        </Field>
                        <Field
                          data-invalid={Boolean(errors?.prompt) || bytes > 8000}
                        >
                          <div className='flex items-center justify-between gap-2'>
                            <FieldLabel
                              htmlFor={`question-prompt-${question.id}`}
                            >
                              {t('Prompt')}
                            </FieldLabel>
                            <span
                              id={`prompt-size-${question.id}`}
                              className={cn(
                                'text-xs tabular-nums',
                                bytes > 8000
                                  ? 'text-destructive'
                                  : 'text-muted-foreground'
                              )}
                            >
                              {formatNumber(bytes, locale)} /{' '}
                              {t('{{bytes}} bytes', {
                                bytes: formatNumber(8000, locale),
                              })}
                            </span>
                          </div>
                          <Textarea
                            id={`question-prompt-${question.id}`}
                            aria-describedby={`prompt-size-${question.id}`}
                            aria-invalid={
                              Boolean(errors?.prompt) || bytes > 8000
                            }
                            {...form.register(`questions.${index}.prompt`)}
                            disabled={pending}
                            rows={6}
                            className='field-sizing-fixed min-h-36 resize-y text-sm leading-relaxed'
                          />
                        </Field>
                      </TitledCard>
                    </div>
                  )
                })}
              </div>
              <FieldDescription className='mt-3 text-xs leading-relaxed'>
                {t(
                  'Up to 5 questions, 8000 bytes per prompt and 50 channel-question pairs per run.'
                )}
              </FieldDescription>
            </section>
          </TabsContent>
          <div hidden={activeTab === 'history'} className='flex flex-col gap-2'>
            {Object.keys(form.formState.errors).length > 0 && (
              <p role='alert' className='text-destructive text-sm'>
                {t(
                  'Complete each question and group, and choose unique execution times in HH:mm format.'
                )}
              </p>
            )}
            <FieldDescription className='text-xs leading-relaxed'>
              {t(
                'Save changes before running a test. Up to 4 runs execute simultaneously, with 4 concurrent requests per run. Additional runs wait in the queue.'
              )}
            </FieldDescription>
          </div>
        </SettingsForm>
        <TabsContent value='history' className='min-w-0'>
          <IntelligenceHistory history={props.data.history} />
        </TabsContent>
      </Tabs>
      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null)
        }}
        title={
          removeTarget?.type === 'question'
            ? t('Remove question?')
            : t('Remove group?')
        }
        desc={
          removeTarget?.type === 'question'
            ? t(
                'This question will be removed from every group. Groups left without questions must select another before saving.'
              )
            : t(
                'Remove this test group and its schedule? Save to apply the change.'
              )
        }
        confirmText={t('Remove')}
        destructive
        disabled={pending}
        handleConfirm={() => {
          if (!removeTarget) return
          if (removeTarget.type === 'group') {
            const index = groups.fields.findIndex(
              (group) => group.id === removeTarget.id
            )
            if (index >= 0 && groups.fields.length > 1) groups.remove(index)
          } else {
            const index = questions.fields.findIndex(
              (question) => question.id === removeTarget.id
            )
            if (index >= 0 && questions.fields.length > 1) {
              form.getValues('groups').forEach((group, groupIndex) => {
                const selected =
                  group.question_indexes ?? selectedQuestions.map((_, i) => i)
                form.setValue(
                  `groups.${groupIndex}.question_indexes`,
                  selected
                    .filter((value) => value !== index)
                    .map((value) => (value > index ? value - 1 : value)),
                  { shouldDirty: true }
                )
              })
              questions.remove(index)
            }
          }
          setRemoveTarget(null)
        }}
      >
        <p className='bg-muted rounded-lg px-3 py-2 text-sm font-medium break-all'>
          {removeTarget?.type === 'question'
            ? getIntelligenceQuestionName(
                selectedQuestions[
                  questions.fields.findIndex(
                    (question) => question.id === removeTarget.id
                  )
                ]?.name ?? '',
                t
              )
            : selectedGroups[
                groups.fields.findIndex(
                  (group) => group.id === removeTarget?.id
                )
              ]?.group}
        </p>
      </ConfirmDialog>
    </SettingsSection>
  )
}
