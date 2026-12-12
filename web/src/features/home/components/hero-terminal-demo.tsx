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
import { ArrowUpRight, Code2, Pause, Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'

import type { HomeTemplate } from '../constants'
import { modelProviders } from '../model-providers'
import { GatewayOverview } from './gateway-overview'

const API_DEMOS = [
  {
    id: 'openai',
    label: 'OpenAI',
    endpoint: '/v1/chat/completions',
    headers: ['Authorization: Bearer $API_KEY'],
    body: `{
    "model": "your-model",
    "messages": [{ "role": "user", "content": "Hello" }]
  }`,
  },
  {
    id: 'responses',
    label: 'Responses',
    endpoint: '/v1/responses',
    headers: ['Authorization: Bearer $API_KEY'],
    body: `{
    "model": "your-model",
    "input": "Hello"
  }`,
  },
  {
    id: 'claude',
    label: 'Claude',
    endpoint: '/v1/messages',
    headers: ['x-api-key: $API_KEY', 'anthropic-version: 2023-06-01'],
    body: `{
    "model": "your-model",
    "max_tokens": 1024,
    "messages": [{ "role": "user", "content": "Hello" }]
  }`,
  },
  {
    id: 'gemini',
    label: 'Gemini',
    endpoint: '/v1beta/models/your-model:generateContent',
    headers: ['x-goog-api-key: $API_KEY'],
    body: `{
    "contents": [{
      "parts": [{ "text": "Hello" }]
    }]
  }`,
  },
]

export function ProtocolPreview(props: {
  template: Exclude<HomeTemplate, 'original'>
}) {
  const { t } = useTranslation()
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [paused, setPaused] = useState(false)
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const [preview, setPreview] = useState<number | null>(null)
  const provider = modelProviders[preview ?? index]
  const demo =
    API_DEMOS.find((item) => item.id === provider.protocol) ?? API_DEMOS[0]

  useEffect(() => {
    if (paused || open || reduceMotion || preview !== null) return
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % modelProviders.length)
    }, 4000)
    return () => window.clearInterval(timer)
  }, [paused, open, reduceMotion, preview])

  const label = paused ? t('Resume animations') : t('Pause animations')
  return (
    <div className='home-router @container' data-paused={paused || open}>
      <GatewayOverview
        template={props.template}
        selected={index}
        preview={preview}
        onPreview={setPreview}
        onSelect={(index) => {
          setIndex(index)
          setPreview(null)
          setPaused(true)
        }}
      />
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('API request example')}
        trigger={
          <Button
            variant='ghost'
            className='min-w-0 gap-2 px-0 hover:bg-transparent'
            aria-label={`${t('API request example')} · ${provider.name}`}
          >
            <Code2 className='text-primary' aria-hidden='true' />
            <span className='flex min-w-0 items-center gap-2'>
              <span>{provider.name}</span>
              <span className='text-muted-foreground truncate font-sans @lg:hidden'>
                {t('API request example')}
              </span>
              <code className='text-muted-foreground hidden text-xs @lg:inline'>
                POST {demo.endpoint}
              </code>
            </span>
            <ArrowUpRight aria-hidden='true' />
          </Button>
        }
      >
        <HeroTerminalDemo initialProtocol={demo.id} />
      </Dialog>
      {!reduceMotion && (
        <Button
          variant='ghost'
          size='icon'
          title={label}
          aria-label={label}
          onClick={() => setPaused(!paused)}
        >
          {paused ? <Play aria-hidden='true' /> : <Pause aria-hidden='true' />}
        </Button>
      )}
    </div>
  )
}

export function HeroTerminalDemo(props: {
  className?: string
  embedded?: boolean
  initialProtocol?: string
}) {
  const { t } = useTranslation()
  const [active, setActive] = useState(props.initialProtocol ?? API_DEMOS[0].id)
  const origin =
    typeof window === 'undefined'
      ? 'https://your-gateway.example'
      : window.location.origin

  return (
    <div
      className={cn(
        'min-w-0 overflow-hidden rounded-2xl border border-border/70 bg-background shadow-sm',
        props.className
      )}
    >
      {!props.initialProtocol && !props.embedded && (
        <div className='border-border/60 flex items-center gap-2 border-b px-5 py-4 text-xs font-medium'>
          <Code2 className='text-primary size-4' aria-hidden='true' />
          {t('API request example')}
        </div>
      )}
      <Tabs
        value={active}
        onValueChange={(value) => setActive(String(value))}
        className='min-w-0 flex-1 gap-0'
      >
        <div className='border-border/60 overflow-x-auto border-b px-1 py-2 sm:px-3'>
          <TabsList
            aria-label={t('API protocol')}
            variant='line'
            className='w-full min-w-max'
          >
            {API_DEMOS.map((demo) => (
              <TabsTrigger
                key={demo.id}
                value={demo.id}
                className='px-0.5 text-xs max-[360px]:text-[11px] sm:px-2'
              >
                {demo.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {API_DEMOS.map((demo) => {
          const request = [
            `curl "${origin}${demo.endpoint}" \\`,
            ...demo.headers.map((header) => `  -H "${header}" \\`),
            '  -H "Content-Type: application/json" \\',
            `  -d '${demo.body}'`,
          ].join('\n')
          return (
            <TabsContent
              key={demo.id}
              value={demo.id}
              className='landing-animate-fade-in min-w-0'
            >
              <div className='flex items-center justify-between gap-3 px-4 pt-2'>
                <span className='bg-primary/8 text-primary rounded-md px-2 py-1 font-mono text-xs font-medium'>
                  POST
                </span>
                <code className='min-w-0 flex-1 truncate text-xs'>
                  {demo.endpoint}
                </code>
                <CopyButton value={request} aria-label={t('Copy example')} />
              </div>
              <pre
                className='text-foreground/85 overflow-auto px-3 pt-2 pb-4 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap sm:px-4 sm:leading-6'
                tabIndex={0}
                aria-label={t('API request example')}
              >
                <code>
                  {props.embedded
                    ? request
                        .split(/("[^"\n]*"|curl\b|-[Hd]\b)/g)
                        .map((part, index) =>
                          index % 2 === 0 ? (
                            part
                          ) : (
                            <span
                              key={index}
                              className={
                                part.startsWith('"')
                                  ? 'text-teal-200'
                                  : 'text-violet-300'
                              }
                            >
                              {part}
                            </span>
                          )
                        )
                    : request}
                </code>
              </pre>
            </TabsContent>
          )
        })}
      </Tabs>
      <p className='border-border/60 bg-muted/20 text-muted-foreground border-t px-4 py-3 text-xs leading-5'>
        {t(
          'Replace $API_KEY and your-model with your API key and an available model.'
        )}
      </p>
    </div>
  )
}
