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
import { BadgePercent, UserPlus } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { ReferralProgramRewards } from './referral-program'

export function ReferralProgramRules(props: {
  rewards: ReferralProgramRewards
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const percent = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumSignificantDigits: 15,
  })
  const rewards = props.rewards
  const hasAcquisition =
    rewards.registrationRewards || rewards.firstTopupRate > 0
  const hasCommission = rewards.walletRatePercent > 0

  return (
    <div className='@container text-sm'>
      <dl
        className={cn(
          'grid gap-4 [overflow-wrap:anywhere]',
          hasAcquisition && hasCommission && '@2xl:grid-cols-2 @2xl:gap-8'
        )}
      >
        {hasAcquisition ? (
          <div className='relative space-y-1 ps-10'>
            <dt className='font-semibold'>
              <IconBadge
                tone='primary'
                size='sm'
                className='absolute start-0 top-0'
              >
                <UserPlus />
              </IconBadge>
              {rewards.registrationRewards
                ? t('New user rewards')
                : t('First top-up rebate')}
            </dt>
            <dd className='text-muted-foreground space-y-1 leading-relaxed text-pretty'>
              {rewards.registrationRewards ? (
                <p>
                  {t(
                    'Signup rewards follow site settings when friends register through your link.'
                  )}
                </p>
              ) : null}
              {rewards.firstTopupRate > 0 ? (
                <p>
                  {t(
                    'Earn {{rate}} of the credited amount on a referral’s first paid top-up.',
                    {
                      rate: percent.format(rewards.firstTopupRate),
                    }
                  )}
                </p>
              ) : null}
            </dd>
          </div>
        ) : null}
        {hasCommission ? (
          <div className='relative space-y-1 ps-10'>
            <dt className='font-semibold'>
              <IconBadge
                tone='success'
                size='sm'
                className='absolute start-0 top-0'
              >
                <BadgePercent />
              </IconBadge>
              {t('Wallet usage commission')}
            </dt>
            <dd className='text-muted-foreground leading-relaxed text-pretty'>
              {t(
                'Earn {{rate}} on settled wallet charges for {{days}} days after signup via your link.',
                {
                  rate: percent.format(rewards.walletRatePercent / 100),
                  days: formatNumber(rewards.days, locale),
                }
              )}
            </dd>
          </div>
        ) : null}
      </dl>
    </div>
  )
}
