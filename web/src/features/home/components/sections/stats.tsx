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
import { Link } from '@tanstack/react-router'
import {
  Activity,
  ArrowUpRight,
  ChartNoAxesCombined,
  KeyRound,
  Wallet,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { AnimateInView } from '@/components/animate-in-view'
import { Button } from '@/components/ui/button'

export function Stats(props: { inquiryLink?: string }) {
  const { t } = useTranslation()
  const capabilities = [
    {
      icon: KeyRound,
      label: t('Access by project'),
      description: t(
        'Issue a separate key for each application and restrict which models it can use.'
      ),
    },
    {
      icon: Wallet,
      label: t('Spending controls'),
      description: t(
        'Compare model prices and set a quota on each key to keep test and production budgets separate.'
      ),
    },
    {
      icon: ChartNoAxesCombined,
      label: t('Usage logs'),
      description: t(
        'Filter requests by model or key to review usage and trace unexpected costs.'
      ),
    },
    {
      icon: Activity,
      label: t('Service monitoring'),
      description: t(
        'Check service status before launch and investigate interruptions alongside your request logs.'
      ),
    },
  ]
  return (
    <section
      id='home-teams'
      className='home-teams scroll-mt-16 px-5 py-12 sm:px-8 lg:py-16'
      aria-labelledby='home-teams-title'
    >
      <div className='mx-auto grid max-w-6xl items-center gap-8 lg:grid-cols-[.8fr_1.7fr] lg:gap-14'>
        <div className='min-w-0'>
          <p className='home-eyebrow mb-3'>{t('Get Started')}</p>
          <h2
            id='home-teams-title'
            className='text-3xl leading-tight font-semibold text-balance sm:text-4xl'
          >
            {t('AI access for teams')}
          </h2>
          <div className='mt-5 flex flex-wrap gap-x-5'>
            <Button
              role='link'
              variant='link'
              className='px-0'
              render={<Link to='/pricing' />}
            >
              {t('Compare models and pricing')}{' '}
              <ArrowUpRight aria-hidden='true' />
            </Button>
            <Button
              role='link'
              variant='link'
              className='px-0'
              render={<Link to='/site-status' />}
            >
              {t('Intelligence Monitor')} <ArrowUpRight aria-hidden='true' />
            </Button>
          </div>
          {props.inquiryLink && (
            <Button
              role='link'
              size='lg'
              className='home-action mt-4 h-auto min-h-11 whitespace-normal'
              render={
                <a
                  href={props.inquiryLink}
                  target='_blank'
                  rel='noopener noreferrer'
                />
              }
            >
              {t('Contact our team')} <ArrowUpRight aria-hidden='true' />
            </Button>
          )}
        </div>
        <ul className='grid gap-x-9 gap-y-7 sm:grid-cols-2'>
          {capabilities.map((item, index) => (
            <AnimateInView
              as='li'
              key={item.label}
              delay={index * 65}
              className='home-capability flex items-start gap-4'
            >
              <span className='bg-background text-primary grid size-11 shrink-0 place-items-center rounded-xl border border-(--home-line)'>
                <item.icon className='size-5' aria-hidden='true' />
              </span>
              <div>
                <h3 className='text-lg font-semibold'>{item.label}</h3>
                <p className='text-muted-foreground mt-1 text-sm leading-6'>
                  {item.description}
                </p>
              </div>
            </AnimateInView>
          ))}
        </ul>
      </div>
    </section>
  )
}
