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
import { Plus, Trash2, Save, Pin, BellRing } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table/static/static-data-table'
import { StaticRowActions } from '@/components/data-table/static/static-row-actions'
import { DateTimePicker } from '@/components/datetime-picker'
import { Dialog } from '@/components/dialog'
import { RichContent } from '@/components/rich-content'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ComboboxInput } from '@/components/ui/combobox-input'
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { getPreviewText } from '@/features/dashboard/lib/text'
import type { AnnouncementItem } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import {
  announcementCategory,
  announcementCategories,
  compareAnnouncements,
  normalizeAnnouncementPins,
} from '@/lib/announcements'
import dayjs from '@/lib/dayjs'
import { formatTimestampRelative } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import { SettingsSwitchField } from '../components/settings-form-layout'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

type Announcement = AnnouncementItem & {
  id: number | string
  publishDate: string
}

type AnnouncementsSectionProps = {
  notice?: string
  enabled: boolean
  data: string
}

const announcementSchema = z.object({
  title: z.string().trim().max(100),
  category: z.string().trim().max(50),
  autoPopup: z.boolean(),
  pinned: z.boolean(),
  content: z
    .string()
    .regex(/\S/, 'Content is required')
    .max(500, 'Content must be less than 500 characters'),
  publishDate: z.string().min(1, 'Publish date is required'),
  type: z.enum(['default', 'ongoing', 'success', 'warning', 'error']),
  extra: z
    .string()
    .max(100, 'Extra must be less than 100 characters')
    .optional(),
})

type AnnouncementFormValues = z.infer<typeof announcementSchema>

const ANNOUNCEMENT_FORM_ID = 'announcement-form'

const typeOptions = [
  {
    value: 'default',
    label: 'Default',
    color: 'bg-gray-500',
    badgeVariant: 'neutral' as const,
  },
  {
    value: 'ongoing',
    label: 'In progress',
    color: 'bg-blue-500',
    badgeVariant: 'info' as const,
  },
  {
    value: 'success',
    label: 'Success',
    color: 'bg-green-500',
    badgeVariant: 'success' as const,
  },
  {
    value: 'warning',
    label: 'Warning',
    color: 'bg-orange-500',
    badgeVariant: 'warning' as const,
  },
  {
    value: 'error',
    label: 'Error',
    color: 'bg-red-500',
    badgeVariant: 'danger' as const,
  },
]

export function AnnouncementsSection({
  enabled,
  notice = '',
  data,
}: AnnouncementsSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const updateOption = useUpdateOption()
  const [drafts, setDrafts] = useState<Announcement[]>([])
  const announcements = useMemo(
    () => normalizeAnnouncementPins(drafts, notice),
    [drafts, notice]
  )
  const categories = useMemo(
    () =>
      announcementCategories(announcements).map((value) => ({
        value,
        label: value,
      })),
    [announcements]
  )
  const [isEnabled, setIsEnabled] = useState(enabled)
  const [hasChanges, setHasChanges] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Announcement['id'][]>([])
  const [showDialog, setShowDialog] = useState(false)
  const [editingAnnouncement, setEditingAnnouncement] =
    useState<Announcement | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<
    'single' | 'batch' | 'category' | null
  >(null)
  const [categoryToDelete, setCategoryToDelete] = useState<string | null>(null)

  const hasNotice = notice.trim() !== ''
  const pinDisabled =
    hasNotice ||
    announcements.some(
      (item) => item.pinned === true && item.id !== editingAnnouncement?.id
    )
  const pinDisabledReason = hasNotice
    ? t('Clear the system notice before pinning an announcement.')
    : t('Unpin the current announcement first.')

  const form = useForm<AnnouncementFormValues>({
    resolver: zodResolver(announcementSchema),
    defaultValues: {
      title: '',
      category: '',
      autoPopup: false,
      pinned: false,
      content: '',
      publishDate: new Date().toISOString(),
      type: 'default',
      extra: '',
    },
  })

  useEffect(() => {
    try {
      const parsed = JSON.parse(data || '[]')
      if (Array.isArray(parsed)) {
        setDrafts(
          parsed.map((item, idx) => ({
            ...item,
            id: item.id ?? `legacy-${idx + 1}`,
          }))
        )
      }
    } catch {
      setDrafts([])
    }
  }, [data])

  useEffect(() => {
    setIsEnabled(enabled)
  }, [enabled])

  const handleToggleEnabled = async (checked: boolean) => {
    try {
      await updateOption.mutateAsync({
        key: 'console_setting.announcements_enabled',
        value: checked,
        notificationMode: 'silent',
      })
      setIsEnabled(checked)
      toast.success(t('Setting saved'))
    } catch (error) {
      handleServerError(error, t('Failed to update setting'))
    }
  }

  const handleAdd = () => {
    if (announcements.length >= 100) {
      toast.error(t('Announcements cannot exceed 100 entries'))
      return
    }
    setEditingAnnouncement(null)
    form.reset({
      title: '',
      category: '',
      autoPopup: false,
      pinned: false,
      content: '',
      publishDate: new Date().toISOString(),
      type: 'default',
      extra: '',
    })
    setShowDialog(true)
  }

  const handleEdit = (announcement: Announcement) => {
    setEditingAnnouncement(announcement)
    form.reset({
      title: announcement.title ?? '',
      category: announcementCategory(announcement),
      autoPopup: announcement.autoPopup === true,
      pinned: announcement.pinned === true,
      content: announcement.content,
      publishDate: announcement.publishDate,
      type: announcement.type ?? 'default',
      extra: announcement.extra || '',
    })
    setShowDialog(true)
  }

  const handleDelete = (announcement: Announcement) => {
    setEditingAnnouncement(announcement)
    setDeleteTarget('single')
  }

  const handleBatchDelete = () => {
    if (selectedIds.length === 0) {
      toast.error(t('Please select items to delete'))
      return
    }
    setDeleteTarget('batch')
  }

  const confirmDelete = () => {
    if (deleteTarget === 'single' && editingAnnouncement) {
      setDrafts(
        announcements.filter((item) => item.id !== editingAnnouncement.id)
      )
      setHasChanges(true)
      toast.success(t('Announcement deleted. Click "Save Settings" to apply.'))
    } else if (deleteTarget === 'category' && categoryToDelete) {
      setDrafts(
        announcements.map((item) =>
          announcementCategory(item) === categoryToDelete
            ? { ...item, category: '' }
            : item
        )
      )
      setHasChanges(true)
      toast.success(t('Category deleted. Click "Save Settings" to apply.'))
    } else if (deleteTarget === 'batch') {
      setDrafts(announcements.filter((item) => !selectedIds.includes(item.id)))
      setSelectedIds([])
      setHasChanges(true)
      toast.success(
        t('{{count}} announcements deleted. Click "Save Settings" to apply.', {
          count: selectedIds.length,
        })
      )
    }
    setDeleteTarget(null)
    setEditingAnnouncement(null)
  }

  const handleSubmitForm = (values: AnnouncementFormValues) => {
    const entry = { ...values, pinned: !pinDisabled && values.pinned }
    if (editingAnnouncement) {
      setDrafts(
        announcements.map((item) =>
          item.id === editingAnnouncement.id ? { ...item, ...entry } : item
        )
      )
      toast.success(t('Announcement updated. Click "Save Settings" to apply.'))
    } else {
      const newId = Math.max(
        Date.now(),
        ...announcements.map((item) =>
          typeof item.id === 'number' ? item.id + 1 : 0
        )
      )
      setDrafts([...announcements, { id: newId, ...entry }])
      toast.success(t('Announcement added. Click "Save Settings" to apply.'))
    }
    setHasChanges(true)
    setShowDialog(false)
  }

  const handleSaveAll = async () => {
    try {
      await updateOption.mutateAsync({
        key: 'console_setting.announcements',
        value: JSON.stringify(announcements),
        notificationMode: 'silent',
      })
      setHasChanges(false)
      toast.success(t('Announcements saved successfully'))
    } catch (error) {
      handleServerError(error, t('Failed to save announcements'))
    }
  }

  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds(checked ? announcements.map((item) => item.id) : [])
  }

  const toggleSelectOne = (id: Announcement['id'], checked: boolean) => {
    setSelectedIds((prev) =>
      checked ? [...prev, id] : prev.filter((item) => item !== id)
    )
  }

  const sortedAnnouncements = useMemo(() => {
    return [...announcements].sort(compareAnnouncements)
  }, [announcements])

  let deleteDescription = t('This announcement will be removed from the list.')
  if (deleteTarget === 'batch') {
    deleteDescription = t(
      '{{count}} announcements will be removed from the list.',
      {
        count: selectedIds.length,
      }
    )
  } else if (deleteTarget === 'category') {
    deleteDescription = t(
      'This removes the category from all announcements. The announcements will be kept.'
    )
  }

  return (
    <SettingsSection title={t('Announcements')}>
      <div className='space-y-4'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap items-center gap-2'>
            <Button onClick={handleAdd} size='sm'>
              <Plus className='mr-2 h-4 w-4' />
              {t('Add Announcement')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              disabled={!categories.length || updateOption.isPending}
              onClick={() => {
                setCategoryToDelete(null)
                setDeleteTarget('category')
              }}
            >
              <Trash2 aria-hidden />
              {t('Delete category')}
            </Button>
            <Button
              onClick={handleBatchDelete}
              size='sm'
              variant='destructive'
              disabled={selectedIds.length === 0}
            >
              <Trash2 className='mr-2 h-4 w-4' />
              {t('Delete (')}
              {selectedIds.length})
            </Button>
            <Button
              onClick={handleSaveAll}
              size='sm'
              variant='secondary'
              disabled={!hasChanges || updateOption.isPending}
            >
              <Save className='mr-2 h-4 w-4' />
              {updateOption.isPending ? t('Saving...') : t('Save Settings')}
            </Button>
          </div>
          <SettingsSwitchField
            checked={isEnabled}
            onCheckedChange={handleToggleEnabled}
            label={t('Enabled')}
            className='py-0'
          />
        </div>

        <StaticDataTable
          data={sortedAnnouncements}
          getRowKey={(announcement) => announcement.id}
          emptyContent={t(
            'No announcements yet. Click "Add Announcement" to create one.'
          )}
          columns={[
            {
              id: 'select',
              header: (
                <Checkbox
                  checked={
                    selectedIds.length === announcements.length &&
                    announcements.length > 0
                  }
                  onCheckedChange={toggleSelectAll}
                />
              ),
              className: 'w-12',
              cell: (announcement) => (
                <Checkbox
                  checked={selectedIds.includes(announcement.id)}
                  onCheckedChange={(checked) =>
                    toggleSelectOne(announcement.id, checked as boolean)
                  }
                />
              ),
            },
            {
              id: 'content',
              header: t('Announcement title'),
              cellClassName: 'max-w-xs',
              cell: (announcement) => (
                <div className='flex items-center gap-2'>
                  {announcement.autoPopup && (
                    <BellRing
                      className='text-primary size-3.5 shrink-0'
                      aria-label={t('Show automatically')}
                    />
                  )}
                  {announcement.pinned && (
                    <Pin
                      className='text-primary size-3.5 shrink-0'
                      aria-label={t('Pinned announcement')}
                    />
                  )}
                  <span className='truncate'>
                    {announcement.title || getPreviewText(announcement.content)}
                  </span>
                </div>
              ),
            },
            {
              id: 'category',
              header: t('Category'),
              cell: (announcement) => announcementCategory(announcement) || '—',
            },
            {
              id: 'publish-date',
              header: t('Publish Date'),
              cell: (announcement) => (
                <div className='flex flex-col gap-1'>
                  <span className='text-sm font-medium'>
                    {formatTimestampRelative(
                      new Date(announcement.publishDate).getTime(),
                      'milliseconds',
                      locale
                    )}
                  </span>
                  <span className='text-muted-foreground text-xs'>
                    {dayjs(announcement.publishDate).format(
                      'YYYY-MM-DD HH:mm:ss'
                    )}
                  </span>
                </div>
              ),
            },
            {
              id: 'type',
              header: t('Status'),
              cell: (announcement) => (
                <StatusBadge
                  label={t(
                    typeOptions.find((opt) => opt.value === announcement.type)
                      ?.label ?? 'Default'
                  )}
                  variant={
                    typeOptions.find((opt) => opt.value === announcement.type)
                      ?.badgeVariant ?? 'neutral'
                  }
                  copyable={false}
                />
              ),
            },
            {
              id: 'extra',
              header: t('Extra'),
              cellClassName: 'text-muted-foreground max-w-xs truncate',
              cell: (announcement) =>
                getPreviewText(announcement.extra ?? '') || '-',
            },
            {
              id: 'actions',
              header: t('Actions'),
              cell: (announcement) => (
                <StaticRowActions
                  editLabel={t('Edit')}
                  deleteLabel={t('Delete')}
                  menuLabel={t('Open menu')}
                  onEdit={() => handleEdit(announcement)}
                  onDelete={() => handleDelete(announcement)}
                />
              ),
            },
          ]}
        />
      </div>

      <Dialog
        open={showDialog}
        onOpenChange={setShowDialog}
        title={
          editingAnnouncement ? t('Edit Announcement') : t('Add Announcement')
        }
        contentClassName='max-w-2xl'
        contentHeight='auto'
        bodyClassName='space-y-4'
        footer={
          <>
            <Button
              type='button'
              variant='outline'
              onClick={() => setShowDialog(false)}
            >
              {t('Cancel')}
            </Button>
            <Button type='submit' form={ANNOUNCEMENT_FORM_ID}>
              {editingAnnouncement ? t('Update') : t('Add')}
            </Button>
          </>
        }
      >
        <Form {...form}>
          <form
            id={ANNOUNCEMENT_FORM_ID}
            onSubmit={form.handleSubmit(handleSubmitForm)}
            className='space-y-4'
          >
            <div className='grid items-end gap-4 sm:grid-cols-[1fr_auto_auto]'>
              <FormField
                control={form.control}
                name='title'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Announcement title')}</FormLabel>
                    <FormControl>
                      <Input
                        maxLength={100}
                        placeholder={t('Leave blank to use the first line')}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='autoPopup'
                render={({ field }) => (
                  <SettingsSwitchField
                    controlId='popup-announcement'
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    label={t('Show automatically')}
                    className='h-8 gap-3 py-0'
                  />
                )}
              />
              <FormField
                control={form.control}
                name='pinned'
                render={({ field }) => (
                  <SettingsSwitchField
                    controlId='pin-announcement'
                    disabled={pinDisabled}
                    description={pinDisabled && pinDisabledReason}
                    checked={!pinDisabled && field.value}
                    onCheckedChange={field.onChange}
                    label={t('Pin announcement')}
                    className='min-h-8 gap-3 py-0 sm:max-w-48'
                  />
                )}
              />
            </div>
            <div className='grid items-start gap-4 sm:grid-cols-2 md:grid-cols-[1.2fr_1fr_2.3fr]'>
              <FormField
                control={form.control}
                name='category'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Category')}</FormLabel>
                    <FormControl>
                      <ComboboxInput
                        allowCustomValue
                        maxLength={50}
                        options={categories}
                        value={field.value}
                        onValueChange={field.onChange}
                        placeholder={t('Select or enter a category')}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='type'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Status')}</FormLabel>
                    <Select
                      items={typeOptions.map((option) => ({
                        value: option.value,
                        label: (
                          <div className='flex items-center gap-2'>
                            <div
                              className={`h-3 w-3 rounded-full ${option.color}`}
                            />
                            {t(option.label)}
                          </div>
                        ),
                      }))}
                      onValueChange={field.onChange}
                      value={field.value}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue
                            placeholder={t('Select announcement type')}
                          />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          {typeOptions.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              <div className='flex items-center gap-2'>
                                <div
                                  className={`h-3 w-3 rounded-full ${option.color}`}
                                />
                                {t(option.label)}
                              </div>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='publishDate'
                render={({ field }) => (
                  <FormItem className='sm:col-span-2 md:col-span-1'>
                    <FormLabel>{t('Publish Date')}</FormLabel>
                    <FormControl>
                      <DateTimePicker
                        value={field.value ? new Date(field.value) : undefined}
                        onChange={(date) =>
                          field.onChange(date ? date.toISOString() : '')
                        }
                        placeholder={t('Select publish date')}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <FormField
              control={form.control}
              name='content'
              render={({ field }) => (
                <FormItem>
                  <Tabs defaultValue='edit'>
                    <div className='flex items-center justify-between'>
                      <FormLabel>{t('Announcement content')}</FormLabel>
                      <TabsList>
                        <TabsTrigger value='edit'>{t('Edit')}</TabsTrigger>
                        <TabsTrigger value='preview'>
                          {t('Preview')}
                        </TabsTrigger>
                      </TabsList>
                    </div>
                    <TabsContent value='edit' keepMounted>
                      <FormControl>
                        <Textarea
                          className='min-h-36'
                          maxLength={500}
                          placeholder={t(
                            'Enter announcement content (supports Markdown/HTML)'
                          )}
                          {...field}
                        />
                      </FormControl>
                    </TabsContent>
                    <TabsContent
                      value='preview'
                      className='max-h-96 min-h-36 overflow-auto rounded-lg border p-3'
                    >
                      <RichContent breaks content={field.value} />
                    </TabsContent>
                  </Tabs>
                  <FormDescription className='text-xs'>
                    {t('Maximum 500 characters. Supports Markdown and HTML.')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='extra'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Extra Notes (Optional)')}</FormLabel>
                  <FormControl>
                    <Input
                      maxLength={100}
                      placeholder={t('Additional information')}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription className='text-xs'>
                    {t(
                      'Optional supplementary information (max 100 characters)'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={
          deleteTarget === 'category'
            ? t('Delete category')
            : t('Are you sure?')
        }
        desc={deleteDescription}
        destructive
        confirmText={t('Delete')}
        disabled={deleteTarget === 'category' && !categoryToDelete}
        handleConfirm={confirmDelete}
      >
        {deleteTarget === 'category' && (
          <Select
            items={categories}
            value={categoryToDelete}
            onValueChange={setCategoryToDelete}
          >
            <SelectTrigger aria-label={t('Category')}>
              <SelectValue placeholder={t('Select a category')} />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {categories.map(({ value }) => (
                  <SelectItem key={value} value={value}>
                    <span className='[overflow-wrap:anywhere] whitespace-normal'>
                      {value}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}
      </ConfirmDialog>
    </SettingsSection>
  )
}
