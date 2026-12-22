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
  AudioLines,
  Check,
  CodeXml,
  Film,
  Image,
  Music2,
  Play,
  Sparkle,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { LoadingState } from '@/components/loading-state'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { AnimationFileStream } from '../lib/animation-file-stream'
import type { RecoveryProgress } from '../lib/file-recovery'
import type { AnimationDraft } from '../types'

import './generation-progress.css'

interface GenerationProgressProps {
  draft: AnimationDraft | null
  recovery: RecoveryProgress | null
  received: AnimationFileStream['received']
  prompt: string
}

const mediaCards = [
  {
    icon: Play,
    color: 'from-sky-300 via-blue-500 to-indigo-600 shadow-blue-500/40',
  },
  {
    icon: Image,
    color: 'from-teal-200 via-cyan-500 to-blue-600 shadow-cyan-500/40',
  },
  {
    icon: AudioLines,
    color: 'from-fuchsia-300 via-violet-500 to-indigo-600 shadow-violet-500/40',
  },
]

function StoryboardArtwork({ compact }: { compact: boolean }) {
  return (
    <div
      aria-hidden
      className={cn(
        'absolute z-10 grid aspect-2/1 max-w-full place-items-center',
        compact ? 'top-0 left-1 h-10' : 'h-full'
      )}
    >
      {mediaCards.map(({ icon: Icon, color }) => (
        <div
          key={color}
          className={cn(
            'studio-media-card absolute grid h-[56%] w-[42%] place-items-center rounded-[26%/38%] border border-white/60 bg-linear-to-br shadow-lg inset-shadow-[0_1px_8px_#ffffff55]',
            color
          )}
        >
          <Icon
            className={cn(
              'size-[44%] drop-shadow-md',
              Icon === Play && 'ml-[4%] fill-white'
            )}
            strokeWidth={1.8}
          />
        </div>
      ))}
      {!compact && (
        <>
          <Sparkle className='absolute top-[6%] right-[21%] size-[16%] fill-current text-sky-100 motion-safe:animate-pulse' />
          <Sparkle className='absolute top-[19%] left-[19%] size-[9%] fill-current text-sky-300 [animation-delay:-1s] motion-safe:animate-pulse' />
        </>
      )}
    </div>
  )
}

export function GenerationProgress({
  draft,
  recovery,
  prompt,
  received,
}: GenerationProgressProps) {
  const { t, i18n } = useTranslation()
  const steps = [
    { label: t('Planning scenes…'), name: t('Storyboard'), icon: Film },
    { label: t('Writing animation code…'), name: t('Code'), icon: CodeXml },
  ]
  if (draft?.reviewPass) {
    steps[1].label = t('Reviewing keyframes ({{pass}}/2)…', {
      pass: draft.reviewPass,
    })
  }
  if (!draft?.reviewPass && draft?.spec.audio !== false) {
    steps.push({
      label: t('Writing the soundtrack…'),
      name: t('Audio'),
      icon: Music2,
    })
  }
  let active = 0
  if (draft) active = draft.composing && steps.length === 3 ? 2 : 1
  const tail = draft?.code.trimEnd().slice(-640).split('\n').slice(-4)
  const thinking = received.reasoning > 0 && !received.content
  let progressLabel = thinking ? t('Thinking...') : steps[active].label
  if (recovery) {
    const values = {
      file: recovery.filename,
      interpolation: { escapeValue: false },
      attempt: formatNumber(
        recovery.attempt,
        toIntlLocale(i18n.resolvedLanguage || i18n.language)
      ),
    }
    progressLabel = recovery.resuming
      ? t('Resuming {{file}} ({{attempt}}/2)…', values)
      : t('Retrying {{file}} ({{attempt}}/2)…', values)
  }
  const size = formatNumber(
    thinking ? received.reasoning : received.content,
    toIntlLocale(i18n.resolvedLanguage || i18n.language)
  )
  return (
    <div className='[container-type:size] relative isolate flex min-h-64 flex-1 flex-col items-center justify-center overflow-hidden rounded-xl bg-slate-950 bg-[radial-gradient(ellipse_at_50%_38%,#152d58,transparent_70%)] px-4 text-white'>
      <div
        aria-hidden
        className='absolute inset-0 -z-10 bg-[radial-gradient(#93c5fd24_1px,transparent_1px)] mask-radial-from-10% mask-radial-to-75% bg-size-[18px_18px]'
      />
      <div className='relative grid h-25 w-full max-w-md place-items-center [@container(height>=23rem)]:h-30 [@container(height>=27rem)]:h-35'>
        <StoryboardArtwork compact={!!draft} />
        {draft ? (
          <div className='flex size-full min-w-0 flex-col overflow-hidden rounded-xl border border-sky-200/15 bg-slate-950/70 shadow-lg'>
            <div className='flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-white/5 pr-3 pl-22 text-xs text-slate-300'>
              <span className='shrink-0 font-mono text-sky-100'>
                {draft.filename}
              </span>
              <span className='truncate tabular-nums [@container(width<24rem)]:hidden'>
                {t('{{size}} characters received', { size })}
              </span>
              <span className='truncate tabular-nums [@container(width>=24rem)]:hidden'>
                {size} {t('characters')}
              </span>
            </div>
            <pre
              aria-hidden='true'
              className='mx-3 my-2 flex min-h-0 flex-1 flex-col justify-end overflow-hidden font-mono text-xs leading-5 text-sky-200'
            >
              {!draft.code && (
                <span className='mb-auto h-4 w-1.5 bg-sky-200 motion-safe:animate-pulse' />
              )}
              {tail?.map((line, index) => (
                <span key={index} className='shrink-0 truncate last:text-white'>
                  {line}
                </span>
              ))}
            </pre>
          </div>
        ) : null}
      </div>
      <div
        role='status'
        className='mt-[clamp(0.75rem,4cqh,1.5rem)] w-full max-w-md text-center'
      >
        <p className='text-lg font-semibold tracking-tight'>{progressLabel}</p>
        <p className='mt-1.5 truncate text-sm text-slate-300'>
          {!draft && (thinking || received.content > 0) ? (
            <span aria-live='off' className='text-sky-200 tabular-nums'>
              {t('{{size}} characters received', { size })}
            </span>
          ) : (
            (draft?.scene?.title ?? prompt)
          )}
        </p>
        <p className='mt-1 text-xs text-slate-400'>
          {t('You can switch menus while this tab stays open.')}
        </p>
      </div>
      <ol className='mt-[clamp(1rem,7cqh,2.5rem)] flex w-full max-w-sm justify-center'>
        {steps.map(({ icon: Icon, label, name }, index) => (
          <li
            key={label}
            aria-current={index === active ? 'step' : undefined}
            className={cn(
              'relative flex w-1/3 flex-col items-center gap-2 text-xs font-medium text-slate-400',
              index === active && 'text-sky-200',
              index < active && 'text-slate-200'
            )}
          >
            {index > 0 ? (
              <span
                aria-hidden
                className={cn(
                  'absolute top-4 right-[calc(50%+1.5rem)] h-px w-[calc(100%-3rem)] bg-slate-700',
                  index <= active && 'bg-sky-400/70'
                )}
              />
            ) : null}
            <span
              aria-hidden
              className={cn(
                'grid size-8 place-items-center rounded-full border border-white/15 bg-slate-900',
                index < active &&
                  'border-sky-400/30 bg-sky-400/15 text-sky-300',
                index === active &&
                  'border-blue-400 bg-blue-500 text-white ring-4 ring-blue-400/15'
              )}
            >
              {index === active ? (
                <LoadingState
                  inline
                  size='sm'
                  className='motion-reduce:[&_svg]:animate-none'
                />
              ) : null}
              {index < active ? <Check className='size-4' /> : null}
              {index > active ? <Icon className='size-4' /> : null}
            </span>
            <span className='max-w-full truncate'>{name}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
