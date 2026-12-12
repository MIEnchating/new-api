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
import {
  CircleAlert,
  LayoutTemplate,
  Network,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  useFieldArray,
  useForm,
  useWatch,
  type UseFormReturn,
} from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { MultiSelect } from '@/components/multi-select'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { TemplateKeysCopyButton } from '@/features/keys/components/template-keys-copy-button'
import { useMediaQuery } from '@/hooks/use-media-query'
import { toIntlLocale } from '@/i18n/languages'
import { getUserGroups } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getSmartRoutingGroups } from '../api'
import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOptionsBulk } from '../hooks/use-update-option'
import {
  createSmartRoutingSchema,
  parseSmartRoutingTemplates,
  serializeSmartRoutingTemplates,
  type SmartRoutingFormValues,
  type SmartRoutingTemplateForm,
} from './smart-routing'

type SmartRoutingSectionProps = {
  defaultValues: {
    'smart_routing_setting.enabled': boolean
    'smart_routing_setting.templates': string
  }
  saveTemplates?: (templates: string) => Promise<void>
  isSaving?: boolean
  showEnabled?: boolean
  showCopy?: boolean
  userMode?: boolean
  maxTemplates?: number
}

type TemplateEditorProps = {
  form: UseFormReturn<SmartRoutingFormValues>
  index: number
  groupNames: string[]
  onRemove: () => void
  showCopy: boolean
  personal?: boolean
}

function newSmartRoutingTemplate(): SmartRoutingTemplateForm {
  return {
    id: `route-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: '',
    description: '',
    enabled: true,
    group_routes: [],
    group_route_sticky: false,
    model_limits: [],
  }
}

function buildFormDefaults(
  defaults: SmartRoutingSectionProps['defaultValues']
): SmartRoutingFormValues {
  return {
    enabled: defaults['smart_routing_setting.enabled'],
    templates: parseSmartRoutingTemplates(
      defaults['smart_routing_setting.templates']
    ),
  }
}

function normalizeFormValues(values: SmartRoutingFormValues) {
  return {
    'smart_routing_setting.enabled': values.enabled,
    'smart_routing_setting.templates': serializeSmartRoutingTemplates(
      values.templates
    ),
  }
}

function PersonalTemplateTab(
  props: Pick<TemplateEditorProps, 'form' | 'index'> & {
    templateId: string
    invalid: boolean
    active: boolean
  }
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [name, enabled, routes] = useWatch({
    control: props.form.control,
    name: [
      `templates.${props.index}.name`,
      `templates.${props.index}.enabled`,
      `templates.${props.index}.group_routes`,
    ],
  })
  const label =
    name ||
    t('Routing template #{{number}}', {
      number: formatNumber(props.index + 1, locale),
    })
  const tab = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (props.active) {
      tab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [props.active])

  return (
    <TabsTrigger
      ref={tab}
      value={props.templateId}
      aria-label={label}
      aria-invalid={props.invalid || undefined}
      title={label}
      className='text-foreground hover:bg-muted data-active:border-primary/25 data-active:bg-primary/10 data-active:text-primary dark:data-active:bg-primary/15 dark:data-active:border-primary/30 dark:data-active:text-primary h-auto max-w-52 min-w-0 flex-none justify-start gap-2.5 rounded-lg px-3 py-2 text-start md:max-w-none md:py-3'
    >
      {props.invalid ? (
        <CircleAlert aria-hidden='true' className='text-destructive' />
      ) : (
        <LayoutTemplate aria-hidden='true' />
      )}
      <span className='grid min-w-0 gap-1'>
        <span className='truncate'>{label}</span>
        <span className='text-muted-foreground hidden items-center gap-1.5 text-xs font-normal md:flex'>
          <span
            className={cn(
              'size-1.5 rounded-full',
              enabled ? 'bg-success' : 'bg-muted-foreground/50'
            )}
          />
          {enabled ? t('Enabled') : t('Disabled')}
          <span aria-hidden='true'>·</span>
          {t('Groups')} {formatNumber(routes?.length ?? 0, locale)}
        </span>
      </span>
    </TabsTrigger>
  )
}

function SmartRoutingTemplateEditor(props: TemplateEditorProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const templateName = useWatch({
    control: props.form.control,
    name: `templates.${props.index}.name`,
  })
  const templateID = useWatch({
    control: props.form.control,
    name: `templates.${props.index}.id`,
  })
  const routeFields = useFieldArray({
    control: props.form.control,
    name: `templates.${props.index}.group_routes`,
  })

  const hasMultipleRoutes = routeFields.fields.length > 1

  return (
    <Card
      className={cn(
        '@container min-w-0 gap-5',
        props.personal &&
          'overflow-visible rounded-none bg-transparent py-0 ring-0'
      )}
    >
      <CardHeader
        className={cn(
          'flex min-w-0 flex-wrap items-center justify-between gap-3',
          props.personal && 'px-0'
        )}
      >
        <CardTitle className='flex min-w-0 items-center gap-2 font-semibold'>
          <SlidersHorizontal
            className='text-primary size-4 shrink-0'
            aria-hidden='true'
          />
          <span className='truncate'>
            {props.personal
              ? t('Template configuration')
              : templateName ||
                t('Routing template #{{number}}', {
                  number: formatNumber(props.index + 1, locale),
                })}
          </span>
        </CardTitle>
        <CardAction className='flex max-w-full flex-wrap items-center gap-3 self-center'>
          {props.showCopy && <TemplateKeysCopyButton templateID={templateID} />}
          <FormField
            control={props.form.control}
            name={`templates.${props.index}.enabled`}
            render={({ field }) => (
              <FormItem className='flex items-center gap-2'>
                <span
                  className='text-muted-foreground text-xs'
                  aria-hidden='true'
                >
                  {field.value ? t('Enabled') : t('Disabled')}
                </span>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    aria-label={t('Enable routing template')}
                  />
                </FormControl>
              </FormItem>
            )}
          />
          <Button
            type='button'
            size='icon-sm'
            variant='ghost'
            className='text-destructive hover:text-destructive'
            aria-label={t('Remove routing template')}
            title={t('Remove routing template')}
            onClick={props.onRemove}
          >
            <Trash2 />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent
        className={cn('min-w-0 space-y-4', props.personal && 'px-0')}
      >
        <div className='grid items-start gap-4 @lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'>
          <FormField
            control={props.form.control}
            name={`templates.${props.index}.name`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Template name')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    className='h-9'
                    placeholder={t('For example: Claude')}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={props.form.control}
            name={`templates.${props.index}.description`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Description')}</FormLabel>
                <FormControl>
                  <Textarea
                    {...field}
                    rows={1}
                    className='max-h-32 min-h-9 resize-y py-2'
                    placeholder={t('Shown to users when creating an API key')}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <FormField
          control={props.form.control}
          name={`templates.${props.index}.group_route_sticky`}
          render={({ field }) => (
            <SettingsSwitchItem className='bg-muted/35 rounded-xl px-3'>
              <SettingsSwitchContent>
                <FormLabel>{t('Group affinity')}</FormLabel>
                <FormDescription className='text-xs leading-5'>
                  {t(
                    'After a fallback route succeeds, keep using that successful group until it fails.'
                  )}
                </FormDescription>
              </SettingsSwitchContent>
              <FormControl>
                <Switch
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              </FormControl>
            </SettingsSwitchItem>
          )}
        />

        <FormField
          control={props.form.control}
          name={`templates.${props.index}.model_limits`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Model Limits')}</FormLabel>
              <FormControl>
                <MultiSelect
                  selected={field.value || []}
                  options={(field.value || []).map((model) => ({
                    label: model,
                    value: model,
                  }))}
                  onChange={field.onChange}
                  allowCreate
                  placeholder={t('Select models (empty for allow all)')}
                />
              </FormControl>
              <FormDescription className='text-xs'>
                {t('Limit which models can be used with this key')}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <div className='space-y-3 border-t pt-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='flex items-center gap-2 font-semibold'>
              <Network aria-hidden='true' className='text-primary size-4' />
              {t('Group routing rules')}
            </div>
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() =>
                routeFields.append({
                  group: '',
                  priority: routeFields.fields.length + 1,
                  cooldown_seconds: 60,
                  enabled: true,
                })
              }
              disabled={routeFields.fields.length >= 100}
            >
              <Plus data-icon='inline-start' />
              {t('Add route group')}
            </Button>
          </div>

          {hasMultipleRoutes && (
            <p className='text-muted-foreground text-xs'>
              {t('Higher priority groups are tried first')}
            </p>
          )}
          {routeFields.fields.length > 0 && (
            <div className='@max-2xl:space-y-3 @2xl:divide-y @2xl:rounded-xl @2xl:border'>
              {routeFields.fields.map((route, routeIndex) => (
                <div
                  key={route.id}
                  className={cn(
                    'group/route bg-muted/15 grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-3 p-3 has-aria-invalid:items-start @max-2xl:rounded-xl @max-2xl:border @2xl:py-2 @2xl:first:pt-3 [&_[data-slot=form-label]]:leading-4',
                    routeIndex > 0 && '@2xl:[&_[data-slot=form-label]]:sr-only',
                    hasMultipleRoutes &&
                      'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] @2xl:grid-cols-[minmax(0,1fr)_5.5rem_8rem_3.5rem_auto]'
                  )}
                >
                  <FormField
                    control={props.form.control}
                    name={`templates.${props.index}.group_routes.${routeIndex}.group`}
                    render={({ field, fieldState }) => (
                      <FormItem
                        className={cn(
                          'min-w-0',
                          hasMultipleRoutes && 'col-span-2 @2xl:col-span-1'
                        )}
                      >
                        <FormLabel>{t('Group')}</FormLabel>
                        <Select
                          value={field.value || null}
                          onValueChange={field.onChange}
                        >
                          <FormControl>
                            <SelectTrigger aria-invalid={fieldState.invalid}>
                              <SelectValue>
                                <span className='truncate' title={field.value}>
                                  {field.value || t('Select a group')}
                                </span>
                              </SelectValue>
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent alignItemWithTrigger={false}>
                            <SelectGroup>
                              {props.groupNames.map((group) => (
                                <SelectItem key={group} value={group}>
                                  {group}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {hasMultipleRoutes && (
                    <>
                      <FormField
                        control={props.form.control}
                        name={`templates.${props.index}.group_routes.${routeIndex}.priority`}
                        render={({ field }) => (
                          <FormItem className='min-w-0'>
                            <FormLabel>{t('Priority')}</FormLabel>
                            <FormControl>
                              <Input
                                type='number'
                                min='0'
                                step='1'
                                value={field.value}
                                onChange={(event) =>
                                  field.onChange(Number(event.target.value))
                                }
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={props.form.control}
                        name={`templates.${props.index}.group_routes.${routeIndex}.cooldown_seconds`}
                        render={({ field }) => (
                          <FormItem className='col-span-3 min-w-0 @2xl:col-span-1'>
                            <FormLabel>
                              {t('Cooldown time (seconds)')}
                            </FormLabel>
                            <FormControl>
                              <Input
                                type='number'
                                min='1'
                                max='31536000'
                                step='1'
                                value={field.value}
                                onChange={(event) =>
                                  field.onChange(Number(event.target.value))
                                }
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </>
                  )}
                  <FormField
                    control={props.form.control}
                    name={`templates.${props.index}.group_routes.${routeIndex}.enabled`}
                    render={({ field }) => (
                      <FormItem
                        className={cn(
                          'justify-items-center',
                          hasMultipleRoutes &&
                            'col-start-3 row-start-1 @2xl:col-start-4'
                        )}
                      >
                        <FormLabel className='text-xs'>{t('Enable')}</FormLabel>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                            className='my-1.5'
                            aria-label={t('Enable route group')}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                  <Button
                    type='button'
                    size='icon-sm'
                    variant='ghost'
                    className={cn(
                      'text-muted-foreground hover:bg-destructive/10 hover:text-destructive my-0.5 group-has-aria-invalid/route:mt-6.5',
                      routeIndex > 0 &&
                        '@2xl:group-has-aria-invalid/route:mt-0.5',
                      hasMultipleRoutes &&
                        'col-start-4 row-start-1 @2xl:col-start-5'
                    )}
                    aria-label={t('Remove route group')}
                    title={t('Remove route group')}
                    onClick={() => routeFields.remove(routeIndex)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
          )}
          <FormField
            control={props.form.control}
            name={`templates.${props.index}.group_routes`}
            render={() => (
              <FormItem>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      </CardContent>
    </Card>
  )
}

export function SmartRoutingSection(props: SmartRoutingSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const desktop = useMediaQuery('(min-width: 768px)')
  const [selectedId, setSelectedId] = useState<string>()
  const updateOptions = useUpdateOptionsBulk()
  const groupsQuery = useQuery({
    queryKey: props.userMode
      ? ['smart-routing-groups', 'user']
      : ['smart-routing-groups'],
    queryFn: async () => {
      if (props.userMode) {
        const response = requireServerSuccess(await getUserGroups())
        return Object.keys(response.data ?? {})
      }
      return requireServerSuccess(await getSmartRoutingGroups()).data ?? []
    },
    staleTime: 60_000,
  })
  const groupNames = (
    Array.isArray(groupsQuery.data)
      ? groupsQuery.data
      : ((groupsQuery.data as { data?: string[] } | undefined)?.data ?? [])
  ).filter((group) => group !== 'auto')
  const formSchema = useMemo(() => createSmartRoutingSchema(t), [t])
  const formDefaults = useMemo(
    () => buildFormDefaults(props.defaultValues),
    [props.defaultValues]
  )
  const baselineRef = useRef(normalizeFormValues(formDefaults))
  const form = useForm<SmartRoutingFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: formDefaults,
  })
  const templateFields = useFieldArray({
    control: form.control,
    name: 'templates',
    keyName: 'fieldKey',
  })

  useResetForm(form, formDefaults)
  useEffect(() => {
    baselineRef.current = normalizeFormValues(formDefaults)
  }, [formDefaults])

  const onSubmit = async (values: SmartRoutingFormValues) => {
    const normalized = normalizeFormValues(values)
    const updates = (
      Object.keys(normalized) as Array<keyof typeof normalized>
    ).filter((key) => normalized[key] !== baselineRef.current[key])

    if (updates.length === 0) {
      toast.info(t('No changes to save'))
      return
    }

    try {
      if (props.saveTemplates) {
        await props.saveTemplates(normalized['smart_routing_setting.templates'])
      } else {
        await updateOptions.mutateAsync({
          options: updates.map((key) => ({ key, value: normalized[key] })),
        })
      }
    } catch (error) {
      handleServerError(error, t('Failed to update setting'))
      return
    }

    baselineRef.current = normalized
    form.reset(values)
    toast.success(t('Setting updated successfully'))
  }

  const maxTemplates = props.userMode ? (props.maxTemplates ?? 10) : 100
  const templates = templateFields.fields
  const activeId =
    templates.find((item) => item.id === selectedId)?.id ?? templates[0]?.id
  const addTemplate = () => {
    if (templates.length >= maxTemplates) return
    const template = newSmartRoutingTemplate()
    templateFields.append(template)
    if (props.userMode) setSelectedId(template.id)
  }
  const save = form.handleSubmit(onSubmit, (errors) => {
    if (!props.userMode) return
    const invalid = templates.find((_, index) => errors.templates?.[index])
    if (invalid) setSelectedId(invalid.id)
  })

  const addButton = (
    <Button
      type='button'
      variant='outline'
      className={cn('shrink-0', props.userMode && 'h-9 gap-2')}
      onClick={addTemplate}
      disabled={templates.length >= maxTemplates}
    >
      <Plus data-icon='inline-start' />
      {t('Add template')}
    </Button>
  )

  return (
    <SettingsSection title={t('Smart Routing')}>
      <Form {...form}>
        <SettingsForm onSubmit={save}>
          <SettingsPageFormActions
            onSave={save}
            isSaving={updateOptions.isPending || props.isSaving}
          />

          {props.showEnabled !== false && (
            <FormField
              control={form.control}
              name='enabled'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>{t('Enable API key smart routing')}</FormLabel>
                    <FormDescription>
                      {t(
                        'Provide routing templates when users create API keys.'
                      )}
                    </FormDescription>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </SettingsSwitchItem>
              )}
            />
          )}

          {templates.length === 0 && (
            <Empty className={cn('min-h-64', !props.userMode && 'border')}>
              <EmptyHeader>
                <EmptyMedia
                  variant='icon'
                  className='bg-primary/10 text-primary size-11'
                >
                  <LayoutTemplate />
                </EmptyMedia>
                <EmptyTitle>{t('No routing templates configured')}</EmptyTitle>
                <EmptyDescription>
                  {t('Add presets such as Claude, OpenAI, or Grok.')}
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>{addButton}</EmptyContent>
            </Empty>
          )}
          {templates.length > 0 && props.userMode && (
            <Tabs
              value={activeId}
              onValueChange={(id) => setSelectedId(String(id))}
              orientation={desktop ? 'vertical' : 'horizontal'}
              className='h-[min(620px,calc(100dvh-13rem))] min-h-64 min-w-0 gap-0'
            >
              <div className='border-border/70 bg-muted/25 flex min-h-0 min-w-0 shrink-0 flex-col gap-2 border-b p-3 md:w-56 md:gap-3 md:border-e md:border-b-0 md:py-5'>
                <div className='flex items-center justify-between gap-2 px-1 md:px-2'>
                  <span className='text-sm font-semibold'>
                    {t('Templates')}
                  </span>
                  <span className='text-muted-foreground text-xs tabular-nums'>
                    {formatNumber(templates.length, locale)} /{' '}
                    {formatNumber(maxTemplates, locale)}
                  </span>
                  {!desktop && <div className='ms-auto'>{addButton}</div>}
                </div>
                {desktop && addButton}
                <TabsList
                  aria-label={t('Routing templates')}
                  className='no-scrollbar w-full min-w-0 justify-start gap-1 overflow-x-auto rounded-none bg-transparent p-1 group-data-horizontal/tabs:h-auto md:min-h-0 md:overflow-x-hidden md:overflow-y-auto'
                >
                  {templates.map((template, index) => (
                    <PersonalTemplateTab
                      key={template.fieldKey}
                      templateId={template.id}
                      form={form}
                      index={index}
                      active={template.id === activeId}
                      invalid={!!form.formState.errors.templates?.[index]}
                    />
                  ))}
                </TabsList>
              </div>
              {templates.map((template, index) => (
                <TabsContent
                  key={template.fieldKey}
                  value={template.id}
                  className='min-h-0 min-w-0 overflow-y-auto overscroll-contain p-4 md:px-6 md:py-5'
                >
                  <SmartRoutingTemplateEditor
                    personal
                    form={form}
                    index={index}
                    groupNames={groupNames}
                    showCopy={props.showCopy === true}
                    onRemove={() => {
                      setSelectedId(
                        (templates[index + 1] ?? templates[index - 1])?.id
                      )
                      templateFields.remove(index)
                    }}
                  />
                </TabsContent>
              ))}
            </Tabs>
          )}
          {templates.length > 0 && !props.userMode && (
            <div className='space-y-4'>
              {templates.map((template, index) => (
                <SmartRoutingTemplateEditor
                  key={template.fieldKey}
                  form={form}
                  index={index}
                  groupNames={groupNames}
                  onRemove={() => templateFields.remove(index)}
                  showCopy={props.showCopy === true}
                />
              ))}
              {addButton}
            </div>
          )}
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
