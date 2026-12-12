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
import { Bell, BellOff, CheckCheck } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AnnouncementList } from '@/components/announcement-list'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useNotifications } from '@/hooks/use-notifications'
import { toIntlLocale } from '@/i18n/languages'
import { announcementCategories } from '@/lib/announcements'
import { formatNumber } from '@/lib/format'

export function NotificationPopover() {
  const notifications = useNotifications()
  return <NotificationDialog {...notifications} />
}

export function NotificationDialog(props: ReturnType<typeof useNotifications>) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const unread = formatNumber(props.unreadKeys.size, locale)
  const total = formatNumber(
    props.announcements.length + (props.notice ? 1 : 0),
    locale
  )
  const categories = [
    ...new Set([
      '',
      ...(props.notice ? [t('System Notice')] : []),
      ...announcementCategories(props.announcements).filter(
        (category) => category !== t('All')
      ),
    ]),
  ]
  const [tab, setTab] = useState('')
  const currentTab = categories.includes(tab) ? tab : ''
  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (!next) setTab('')
        props.onOpenChange(next)
      }}
      trigger={
        <Button
          variant='ghost'
          size='icon'
          className='relative size-9'
          aria-label={t('Notifications')}
        >
          <Bell className='size-[1.2rem]' />
          {!props.muted && props.unreadKeys.size > 0 && (
            <span className='bg-destructive text-destructive-foreground absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums'>
              {props.unreadKeys.size > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      }
      title={
        <>
          {t('Announcement updates')}
          <span className='text-muted-foreground text-xs font-normal'>
            {unread} {t('Unread')}
          </span>
        </>
      }
      titleClassName='flex items-center gap-2.5 text-base font-semibold'
      headerClassName='py-4 pe-10 ps-5 border-b sm:py-5 sm:ps-6'
      contentHeight='var(--notifications-height)'
      contentClassName='gap-0 overflow-hidden p-0 [--notifications-height:min(72dvh,38rem)] sm:max-w-5xl sm:p-0 md:[--notifications-height:min(69dvh,36rem)] [&_[data-slot=dialog-close]]:sm:top-3.5 [&_[data-slot=dialog-close]]:sm:right-5'
      bodyClassName='py-0'
      footerClassName='mx-0 mb-0 flex-row flex-wrap items-center justify-between px-3 py-3 sm:mx-0 sm:mb-0 sm:justify-between sm:px-5 sm:py-3'
      footer={
        <>
          <Button
            variant='outline'
            size='sm'
            onClick={() => {
              setTab('')
              props.onCloseForToday()
            }}
          >
            <BellOff />
            {t('Mute for today')}
          </Button>
          <span className='text-muted-foreground hidden text-xs sm:inline'>
            {t('Total announcements: {{total}}', { total })}
          </span>
          <div className='flex gap-2'>
            <Button
              variant='outline'
              size='sm'
              disabled={!props.unreadKeys.size}
              onClick={props.onMarkAllRead}
            >
              <CheckCheck />
              {t('Mark all as read')}
            </Button>
            <Button
              variant='outline'
              className='hidden sm:inline-flex'
              size='sm'
              onClick={() => {
                setTab('')
                props.onOpenChange(false)
              }}
            >
              {t('Close')}
            </Button>
          </div>
        </>
      }
    >
      <Tabs
        value={currentTab}
        onValueChange={(value) => setTab(String(value))}
        className='h-full min-h-0 gap-0'
      >
        <div className='shrink-0 overflow-x-auto overflow-y-hidden border-b px-2 sm:px-5'>
          <TabsList
            variant='line'
            aria-label={t('Announcement updates')}
            className='gap-1 px-0 group-data-horizontal/tabs:h-10 sm:gap-3'
          >
            {categories.map((category) => (
              <TabsTrigger
                key={category}
                value={category}
                className='flex-none px-2 text-xs sm:px-2.5 sm:text-sm'
              >
                {category || t('All')}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {categories.map((category) => (
          <TabsContent
            key={category}
            value={category}
            className='flex min-h-0 flex-col overflow-hidden md:flex-row'
          >
            <AnnouncementList
              category={category}
              initialKey={category ? undefined : props.initialKey}
              unreadKeys={props.unreadKeys}
              onRead={props.onRead}
              announcements={props.announcements}
              notice={props.notice}
              loading={props.loading}
            />
          </TabsContent>
        ))}
      </Tabs>
    </Dialog>
  )
}
