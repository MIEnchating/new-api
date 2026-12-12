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
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'

import { RedemptionWallet } from '../redemption-wallet'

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
      title={
        <>
          <span className='mx-auto mb-1 block w-48 max-w-[32dvh] sm:w-56'>
            <RedemptionWallet credited />
          </span>
          {t('Redemption successful')}
        </>
      }
      description={t('Your reward has been added to your wallet.')}
      showCloseButton={false}
      contentClassName='redeem-success max-w-[min(25rem,calc(100%-2rem))] gap-5 rounded-3xl p-5 shadow-xl duration-200 motion-reduce:transition-none motion-reduce:data-starting-style:scale-100 motion-reduce:data-starting-style:opacity-100 sm:max-w-[25rem] sm:p-6 [&_[data-slot=dialog-body]]:shrink-0'
      headerClassName='items-center gap-1.5 text-center'
      titleClassName='text-2xl font-bold tracking-tight'
      descriptionClassName='text-sm leading-relaxed'
      bodyClassName='space-y-5'
    >
      <div className='redeem-ticket @container relative overflow-hidden rounded-2xl px-4 py-5 text-center'>
        <p className='text-muted-foreground flex items-center justify-center gap-3 text-sm font-medium before:w-10 before:border-t before:border-dashed before:border-current/40 after:w-10 after:border-t after:border-dashed after:border-current/40'>
          {t('Amount received')}
        </p>
        <p
          style={{
            fontSize: `clamp(1rem, ${145 / amount.length}cqi, min(10vw, 3rem))`,
          }}
          className='redeem-amount mt-2 leading-tight font-bold tracking-tight wrap-anywhere text-blue-700 tabular-nums dark:text-blue-200'
        >
          {amount}
        </p>
      </div>
      <Button
        type='button'
        onClick={props.onClose}
        className='redeem-action h-auto min-h-12 w-full rounded-xl text-base font-semibold whitespace-normal'
      >
        {t('Collect reward')}
      </Button>
    </Dialog>
  )
}
