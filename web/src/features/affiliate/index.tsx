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
import {
  ArrowRightLeft,
  Gift,
  Link2,
  TrendingUp,
  Users,
  WalletCards,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Main } from '@/components/layout'
import {
  CardStaggerContainer,
  CardStaggerItem,
} from '@/components/page-transition'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { getAffiliateCode, transferAffiliateQuota } from '@/features/wallet/api'
import { TransferDialog } from '@/features/wallet/components/dialogs/transfer-dialog'
import { useTopupInfo } from '@/features/wallet/hooks/use-topup-info'
import { generateAffiliateLink } from '@/features/wallet/lib'
import type { UserWalletData } from '@/features/wallet/types'
import { useIsAdmin } from '@/hooks/use-admin'
import { useStatus } from '@/hooks/use-status'
import { useSystemConfig } from '@/hooks/use-system-config'
import { getSelf } from '@/lib/api'
import { formatQuota } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { AffiliateBackfillDialog } from './backfill-dialog'
import { InvitationHistoryDialog } from './invitation-history-dialog'
import { getReferralProgramRewards } from './referral-program'
import { ReferralProgramRules } from './referral-program-rules'

export function Affiliate() {
  const { t } = useTranslation()
  const isAdmin = useIsAdmin()
  const { status } = useStatus()
  const rewards = getReferralProgramRewards(status?.referral_program)
  const { currency } = useSystemConfig()
  const { topupInfo } = useTopupInfo()
  const [user, setUser] = useState<UserWalletData | null>(null)
  const [affiliateLink, setAffiliateLink] = useState('')
  const [loading, setLoading] = useState(true)
  const [transferOpen, setTransferOpen] = useState(false)
  const [transferring, setTransferring] = useState(false)

  const loadUser = useCallback(async () => {
    setLoading(true)
    try {
      const response = requireServerSuccess(await getSelf())
      if (response.success && response.data) {
        setUser(response.data as UserWalletData)
      }
    } catch (error) {
      handleServerError(error, t('Failed to load referral rewards'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    let cancelled = false
    const loadAffiliateCode = async () => {
      try {
        const response = requireServerSuccess(await getAffiliateCode())
        if (!cancelled && response.success && response.data) {
          setAffiliateLink(generateAffiliateLink(response.data))
        }
      } catch (error) {
        if (!cancelled) {
          handleServerError(error, t('Failed to load referral rewards'))
        }
      }
    }
    void loadAffiliateCode()
    return () => {
      cancelled = true
    }
  }, [t])

  useEffect(() => {
    void loadUser()
  }, [loadUser])

  const quotaUnit = currency?.quotaPerUnit || 1
  const complianceConfirmed = topupInfo?.payment_compliance_confirmed !== false
  const handleTransfer = async (amount: number) => {
    setTransferring(true)
    try {
      const response = await transferAffiliateQuota({ quota: amount })
      if (!response.success) {
        handleServerError(response, t('Transfer failed'))
        return false
      }
      toast.success(t('Transfer successful'))
      await loadUser()
      return true
    } catch (error) {
      handleServerError(error, t('Transfer failed'))
      return false
    } finally {
      setTransferring(false)
    }
  }

  return (
    <Main>
      <div className='min-h-0 min-w-0 flex-1 overflow-auto px-4 py-5 sm:px-6 sm:py-8'>
        <CardStaggerContainer className='@container mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-5'>
          <CardStaggerItem>
            <header className='flex flex-wrap items-center justify-between gap-3'>
              <div className='flex min-w-0 items-center gap-3'>
                <IconBadge tone='primary' size='lg'>
                  <Gift />
                </IconBadge>
                <h1 className='text-xl font-semibold sm:text-2xl'>
                  {t('Referral Program')}
                </h1>
              </div>
              <div className='flex max-w-full flex-wrap gap-2 @max-sm:*:grow'>
                {isAdmin ? (
                  <AffiliateBackfillDialog
                    onSuccess={loadUser}
                    disabled={!complianceConfirmed}
                  />
                ) : null}
                <InvitationHistoryDialog />
              </div>
            </header>
          </CardStaggerItem>

          <CardStaggerItem>
            <div
              role='group'
              aria-label={t('Referral Program')}
              className='grid min-w-0 grid-cols-2 gap-y-5 border-t pt-5 @2xl:grid-cols-[1.5fr_1fr_1fr] @2xl:gap-y-7 @2xl:pt-7'
              data-testid='affiliate-summary'
            >
              {[
                {
                  label: t('Available referral balance'),
                  value: formatQuota(user?.aff_quota ?? 0),
                  icon: WalletCards,
                  tone: 'primary' as const,
                  primary: true,
                },
                {
                  label: t('Total referral income'),
                  value: formatQuota(user?.aff_history_quota ?? 0),
                  icon: TrendingUp,
                  tone: 'success' as const,
                },
                {
                  label: t('People invited'),
                  value: String(user?.aff_count ?? 0),
                  icon: Users,
                  tone: 'chart-4' as const,
                },
              ].map((stat) => (
                <section
                  key={stat.label}
                  className={cn(
                    'flex min-w-0 flex-wrap items-center justify-between gap-3 [overflow-wrap:anywhere]',
                    stat.primary
                      ? 'col-span-2 @2xl:col-span-1 @2xl:border-e @2xl:pe-6'
                      : 'items-start even:pe-2 nth-3:border-s @max-2xl:nth-3:ps-4 @2xl:ps-8'
                  )}
                >
                  <div className='relative min-w-0 @3xl:ps-14'>
                    <div className='text-muted-foreground flex items-center gap-2 text-sm font-medium'>
                      <IconBadge
                        tone={stat.tone}
                        size='lg'
                        className='size-6 @3xl:absolute @3xl:start-0 @3xl:top-2 @3xl:size-10 [&>svg]:size-3.5 @3xl:[&>svg]:size-5'
                      >
                        <stat.icon />
                      </IconBadge>
                      {stat.label}
                    </div>
                    {loading ? (
                      <Skeleton className='mt-2 h-8 w-24 max-w-full' />
                    ) : (
                      <div className='mt-1 text-lg font-semibold tabular-nums @xs:text-xl @sm:text-2xl @2xl:text-3xl'>
                        {stat.value}
                      </div>
                    )}
                  </div>
                  {stat.primary ? (
                    <>
                      <Button
                        type='button'
                        variant='outline'
                        className='h-auto min-h-10 max-w-full px-3 py-2 whitespace-normal @2xl:min-h-9 @2xl:text-xs'
                        onClick={() => setTransferOpen(true)}
                        disabled={
                          (user?.aff_quota ?? 0) < quotaUnit ||
                          transferring ||
                          !complianceConfirmed
                        }
                      >
                        <ArrowRightLeft aria-hidden='true' />
                        {t('Transfer to Balance')}
                      </Button>
                      {!complianceConfirmed ? (
                        <p className='text-muted-foreground basis-full text-xs leading-5'>
                          {t(
                            'Referral reward transfer is disabled until the administrator confirms compliance terms.'
                          )}
                        </p>
                      ) : null}
                    </>
                  ) : null}
                </section>
              ))}
              <Card
                data-card-hover='false'
                className='col-span-full min-w-0 gap-0 p-0'
              >
                <section className='bg-primary/5 flex min-w-0 items-center gap-6 p-4 @2xl:px-7 @2xl:py-5'>
                  <div className='min-w-0 flex-1 space-y-4'>
                    <h2 className='flex items-center gap-2 text-base font-semibold @2xl:text-lg'>
                      <Link2
                        className='text-primary size-5'
                        aria-hidden='true'
                      />
                      {t('Referral link')}
                    </h2>
                    <div className='flex flex-col gap-2 @lg:flex-row'>
                      {loading && !affiliateLink ? (
                        <Skeleton className='h-11 min-w-0 @lg:flex-1' />
                      ) : (
                        <Input
                          value={affiliateLink}
                          readOnly
                          aria-label={t('Referral link')}
                          className='bg-background dark:bg-background h-11 px-3 font-mono text-sm @lg:flex-1'
                        />
                      )}
                      <CopyButton
                        value={affiliateLink}
                        disabled={!affiliateLink}
                        size='default'
                        variant='default'
                        tooltip={t('Copy referral link')}
                        aria-label={t('Copy referral link')}
                        className='text-background h-auto min-h-11 w-full max-w-full bg-[color-mix(in_oklab,var(--primary)_65%,var(--foreground))] px-4 py-2 whitespace-normal hover:opacity-90 @lg:w-auto'
                        iconClassName='text-current'
                      >
                        {t('Copy referral link')}
                      </CopyButton>
                    </div>
                  </div>
                  {/* Keep dense codes readable at 132px. Longer URLs remain copyable. */}
                  {affiliateLink && affiliateLink.length <= 256 ? (
                    <QRCodeSVG
                      role='img'
                      aria-label={t('Referral link')}
                      value={affiliateLink}
                      size={132}
                      marginSize={4}
                      className='ring-foreground/10 hidden shrink-0 rounded-lg ring-1 @3xl:block'
                    />
                  ) : null}
                </section>
                {rewards ? (
                  <section className='space-y-4 border-t p-4 @2xl:p-7'>
                    <h2 className='text-base font-semibold'>{t('Rules')}</h2>
                    <ReferralProgramRules rewards={rewards} />
                  </section>
                ) : null}
              </Card>
            </div>
          </CardStaggerItem>
        </CardStaggerContainer>
      </div>
      <TransferDialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        onConfirm={handleTransfer}
        availableQuota={user?.aff_quota ?? 0}
        transferring={transferring}
      />
    </Main>
  )
}
