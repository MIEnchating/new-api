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
import { Gift, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'

interface RedemptionSuccessDialogProps {
  quota: number
  onClose: () => void
}

export function RedemptionSuccessDialog(props: RedemptionSuccessDialogProps) {
  const { t, i18n } = useTranslation()
  const amount = formatQuotaWithCurrency(props.quota, {
    abbreviate: false,
    locale: toIntlLocale(i18n.resolvedLanguage || i18n.language),
  })

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      title={t('Redemption successful')}
      description={t('Your reward has been added to your wallet.')}
      showCloseButton={false}
      contentClassName='max-w-[calc(100%-2rem)] gap-6 p-6 shadow-xl duration-300 data-starting-style:scale-90 motion-reduce:transition-none motion-reduce:data-starting-style:scale-100 motion-reduce:data-starting-style:opacity-100 sm:max-w-sm sm:p-7'
      headerClassName='items-center gap-2 text-center'
      titleClassName='text-xl font-semibold'
      descriptionClassName='text-sm leading-relaxed'
      bodyClassName='space-y-6'
    >
      <div
        className='motion-safe:animate-in motion-safe:zoom-in-50 border-primary/20 bg-primary/10 relative mx-auto flex size-24 items-center justify-center rounded-full border motion-safe:duration-500'
        aria-hidden='true'
      >
        <Gift className='text-primary size-12' strokeWidth={1.5} />
        <Sparkles className='text-primary absolute -top-1 -right-2 size-6' />
      </div>
      <div className='motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-3 border-border bg-muted/50 text-foreground space-y-3 rounded-2xl border px-4 py-7 text-center motion-safe:duration-500'>
        <p className='text-muted-foreground text-sm font-medium'>
          {t('Amount received')}
        </p>
        <p className='text-4xl leading-tight font-bold tracking-tight break-words tabular-nums sm:text-5xl'>
          {amount}
        </p>
      </div>
      <Button
        type='button'
        onClick={props.onClose}
        className='h-12 w-full text-base font-semibold'
      >
        {t('Collect reward')}
      </Button>
    </Dialog>
  )
}
