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
import { CircleAlert, ChevronDown } from 'lucide-react'
import { useId } from 'react'
import { useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

import type { InvoiceDetails } from '../lib/schema'

export function InvoiceDetailsFields(props: {
  disabled?: boolean
  wide?: boolean
}) {
  const { t } = useTranslation()
  const form = useFormContext<InvoiceDetails>()
  const prefix = useId()
  const fields = [
    { name: 'title', label: t('Invoice title'), maxLength: 200, type: 'text' },
    {
      name: 'tax_id',
      label: t('Tax identification number'),
      maxLength: 32,
      type: 'text',
    },
    { name: 'email', label: t('Invoice email'), maxLength: 254, type: 'email' },
  ] as const
  const optionalFields = [
    {
      name: 'invoice_address',
      label: t('Invoice address'),
      maxLength: 300,
      type: 'text',
    },
    {
      name: 'invoice_phone',
      label: t('Invoice phone number'),
      maxLength: 50,
      type: 'tel',
    },
    { name: 'bank_name', label: t('Bank name'), maxLength: 100, type: 'text' },
    {
      name: 'bank_account',
      label: t('Bank account number'),
      maxLength: 64,
      type: 'text',
    },
  ] as const
  return (
    <>
      {fields.map((field) => (
        <div key={field.name} className='grid min-w-0 gap-1.5'>
          <div className='flex items-center gap-1'>
            <Label htmlFor={`${prefix}-${field.name}`}>{field.label}</Label>
            <span className='text-destructive' aria-hidden='true'>
              *
            </span>
          </div>
          <Input
            id={`${prefix}-${field.name}`}
            type={field.type}
            maxLength={field.maxLength}
            className='bg-background'
            aria-required='true'
            {...form.register(field.name)}
            disabled={props.disabled}
            aria-invalid={Boolean(form.formState.errors[field.name])}
            aria-describedby={
              form.formState.errors[field.name]
                ? `${prefix}-${field.name}-error`
                : undefined
            }
          />
          {form.formState.errors[field.name] && (
            <p
              id={`${prefix}-${field.name}-error`}
              role='alert'
              className='text-destructive bg-destructive/10 flex items-start gap-2 rounded-md px-2.5 py-2 text-sm'
            >
              <CircleAlert
                className='mt-0.5 size-4 shrink-0'
                aria-hidden='true'
              />
              {t('Invalid invoice application details')}
            </p>
          )}
        </div>
      ))}
      <Collapsible className='bg-background rounded-xl border'>
        <CollapsibleTrigger
          aria-label={t('Optional invoice details')}
          render={
            <Button
              variant='ghost'
              type='button'
              className='group h-auto min-h-11 w-full justify-between gap-3 rounded-xl px-3 py-3 text-start whitespace-normal aria-expanded:rounded-b-none'
            />
          }
        >
          <span className='flex-1'>{t('Optional invoice details')}</span>
          <span className='text-muted-foreground text-xs font-normal'>
            {t('Optional')}
          </span>
          <ChevronDown
            className='text-muted-foreground size-4 transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none'
            aria-hidden='true'
          />
        </CollapsibleTrigger>
        <CollapsibleContent keepMounted>
          <div
            className={cn(
              'bg-muted/20 grid gap-3 rounded-b-xl border-t p-3',
              props.wide && 'sm:grid-cols-2'
            )}
          >
            {optionalFields.map((field) => (
              <div key={field.name} className='grid min-w-0 gap-2'>
                <Label htmlFor={`${prefix}-${field.name}`}>{field.label}</Label>
                <Input
                  id={`${prefix}-${field.name}`}
                  className='bg-background'
                  type={field.type}
                  maxLength={field.maxLength}
                  {...form.register(field.name)}
                  disabled={props.disabled}
                  aria-invalid={Boolean(form.formState.errors[field.name])}
                  aria-describedby={
                    form.formState.errors[field.name]
                      ? `${prefix}-${field.name}-error`
                      : undefined
                  }
                />
                {form.formState.errors[field.name] && (
                  <p
                    id={`${prefix}-${field.name}-error`}
                    role='alert'
                    className='text-destructive bg-destructive/10 flex items-start gap-2 rounded-md px-2.5 py-2 text-sm'
                  >
                    <CircleAlert
                      className='mt-0.5 size-4 shrink-0'
                      aria-hidden='true'
                    />
                    {t('Invalid invoice application details')}
                  </p>
                )}
              </div>
            ))}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </>
  )
}
