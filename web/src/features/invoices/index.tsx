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
import { Files, ListChecks, Plus, ReceiptText } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { InvoiceApplicationForm } from './components/application-form'
import { InvoiceCopySettingsDialog } from './components/copy-settings'
import { InvoiceEmailTemplatesDialog } from './components/email-templates'
import { InvoiceOrderManagement } from './components/invoice-order-management'
import { InvoiceNotificationDialog } from './components/notification-settings'
import { InvoiceRequestList } from './components/request-list'
import { InvoiceSettingsDialog } from './components/settings'
import { InvoiceTemplatesDialog } from './components/templates-dialog'

export function InvoicesPage(props: { admin?: boolean }) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const viewAll = Boolean(props.admin) || (user?.role ?? 0) >= ROLE.ADMIN
  const [applying, setApplying] = useState(false)
  const [adminView, setAdminView] = useState('applications')
  return (
    <SectionPageLayout fixedContent>
      <SectionPageLayout.Title>
        <span className='flex items-center gap-2.5'>
          <IconBadge tone='primary' size='title' className='max-sm:hidden'>
            <ReceiptText />
          </IconBadge>
          <span className='truncate'>
            {props.admin ? t('Invoice management') : t('Invoice applications')}
          </span>
        </span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        {props.admin && (
          <div className='flex max-w-full flex-wrap items-center justify-end gap-2'>
            <InvoiceSettingsDialog />
            <InvoiceEmailTemplatesDialog />
            <InvoiceNotificationDialog />
            <InvoiceCopySettingsDialog />
          </div>
        )}
        {!props.admin && (
          <>
            <InvoiceTemplatesDialog key={`templates-${user?.id ?? 'guest'}`} />
            <InvoiceApplicationForm
              key={user?.id ?? 'guest'}
              open={applying}
              onOpenChange={setApplying}
              onSubmitted={() => setApplying(false)}
              trigger={
                <Button>
                  <Plus aria-hidden='true' />
                  {t('Request invoice')}
                </Button>
              }
            />
          </>
        )}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        {viewAll ? (
          <Tabs
            value={adminView}
            onValueChange={(value) => {
              if (value) setAdminView(value)
            }}
            className='flex h-full min-h-0 flex-col gap-3'
          >
            <TabsList
              className='max-sm:w-full'
              aria-label={t('Invoice management')}
            >
              <TabsTrigger value='applications'>
                <Files aria-hidden='true' />
                {t('Invoice applications')}
              </TabsTrigger>
              <TabsTrigger value='orders'>
                <ListChecks aria-hidden='true' />
                {t('Invoice status')}
              </TabsTrigger>
            </TabsList>
            <TabsContent value='applications' className='min-h-0 flex-1'>
              {adminView === 'applications' && (
                <InvoiceRequestList
                  key='all'
                  admin
                  defaultStatus={props.admin ? 'pending' : ''}
                />
              )}
            </TabsContent>
            <TabsContent value='orders' className='min-h-0 flex-1'>
              {adminView === 'orders' && <InvoiceOrderManagement />}
            </TabsContent>
          </Tabs>
        ) : (
          <InvoiceRequestList key='self' admin={false} />
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
