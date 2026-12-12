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
import CherryStudio from '@lobehub/icons/es/CherryStudio/components/Mono.js'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, Code2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { AnimateInView } from '@/components/animate-in-view'
import { ProviderBadge } from '@/components/provider-badge'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'

export function HowItWorks({ docsUrl }: { docsUrl: string }) {
  const { t } = useTranslation()
  const steps = [
    {
      title: t('Create an API key'),
      desc: t('Set up a key in the console and define how it can be used.'),
    },
    {
      title: t('Choose a model'),
      desc: t('Compare available models and pricing for your workload.'),
    },
    {
      title: t('Connect your application'),
      desc: t(
        'Use the API address and key in your SDK or compatible application.'
      ),
    },
  ]
  const questions = [
    {
      question: t('Can I keep my current SDK?'),
      answer: t(
        'If your SDK supports a custom base URL, set the gateway address, key and model ID. Test one request with the matching API example before switching traffic.'
      ),
    },
    {
      question: t('How can I estimate monthly costs?'),
      answer: t(
        'Run a sample of typical requests. Divide the logged cost by the number of requests, then multiply by your expected monthly volume. Repeat for each model.'
      ),
    },
    {
      question: t('How do I run a limited pilot?'),
      answer: t(
        'Create a separate key with an expiry date, a limited quota and only the models needed for the pilot. Review usage before expanding access.'
      ),
    },
  ]
  return (
    <section
      className='home-integration mx-auto grid max-w-7xl gap-10 px-5 py-12 sm:px-8 lg:grid-cols-2 lg:gap-16 lg:px-16 lg:py-16'
      aria-labelledby='home-integration-title'
    >
      <AnimateInView>
        <h2 id='home-integration-title' className='text-3xl font-semibold'>
          {t('Three steps to get started')}
        </h2>
        <ol className='home-steps mt-7 grid gap-5'>
          {steps.map((step, index) => (
            <li key={step.title} className='relative flex gap-4'>
              <span
                className='home-step-number grid size-9 shrink-0 place-items-center rounded-full border font-mono text-sm'
                aria-hidden='true'
              >
                0{index + 1}
              </span>
              <div>
                <h3 className='font-semibold'>{step.title}</h3>
                <p className='text-muted-foreground mt-1 text-sm leading-6'>
                  {step.desc}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <div className='mt-6 flex flex-wrap gap-x-5 gap-y-2'>
          <Button
            role='link'
            variant='outline'
            className='h-auto min-h-10 max-w-full px-4 whitespace-normal'
            render={
              docsUrl.startsWith('http') ? (
                <a href={docsUrl} target='_blank' rel='noopener noreferrer' />
              ) : (
                <Link to={docsUrl} />
              )
            }
          >
            {t('Read the documentation')} <ArrowUpRight aria-hidden='true' />
          </Button>
          <Button
            role='link'
            variant='link'
            className='h-auto min-h-10 max-w-full px-0 whitespace-normal'
            render={<a href='#home-api-example' />}
          >
            <Code2 aria-hidden='true' />
            {t('View API example')}
          </Button>
        </div>
      </AnimateInView>
      <AnimateInView delay={100} className='min-w-0'>
        <h2 className='text-3xl font-semibold'>{t('FAQ')}</h2>
        <Accordion className='mt-3'>
          {questions.map((item) => (
            <AccordionItem key={item.question} value={item.question}>
              <AccordionTrigger className='items-center py-5 text-base'>
                {item.question}
              </AccordionTrigger>
              <AccordionContent className='text-muted-foreground pb-5 leading-7'>
                {item.answer}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
        <div className='border-border flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-6'>
          <p className='text-muted-foreground text-sm'>
            {t('Supported Applications')}
          </p>
          <a
            href='https://cherry-ai.com'
            target='_blank'
            rel='noopener noreferrer'
            className='flex items-center gap-2 text-sm hover:underline'
          >
            <ProviderBadge
              label='Cherry Studio'
              iconNode={<CherryStudio size={18} />}
              colorText={false}
              type='text'
              copyable={false}
            />
            <ArrowUpRight className='size-3.5' aria-hidden='true' />
          </a>
          <a
            href='https://ccswitch.io'
            target='_blank'
            rel='noopener noreferrer'
            className='flex items-center gap-2 text-sm hover:underline'
          >
            <img alt='' className='size-5' src='/images/cc-switch.png' /> CC
            Switch
            <ArrowUpRight className='size-3.5' aria-hidden='true' />
          </a>
        </div>
        <p className='text-muted-foreground mt-2 text-xs leading-5'>
          {t(
            'Supports one-click configuration and perfectly adapts to NewAPI multi-protocol configuration.'
          )}
        </p>
      </AnimateInView>
    </section>
  )
}
