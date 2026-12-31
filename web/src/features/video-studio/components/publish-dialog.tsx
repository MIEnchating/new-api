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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { animationProject } from '../lib/animation-project'
import type { AnimationWork } from '../types'
import { AnimationSettings } from './animation-settings'

export function PublishDialog(props: {
  work: AnimationWork
  video: Blob
  url: string
  onClose: () => void
  onSubmitted: (id: number) => void
}) {
  const { t } = useTranslation()
  const [title, setTitle] = useState('')
  const client = useQueryClient()
  const publish = useMutation({
    retry: false,
    meta: { errorToast: false },
    mutationFn: async () => {
      const form = new FormData()
      form.set('title', title.trim())
      form.set('model', props.work.model)
      form.set('group', props.work.group)
      form.set('effort', props.work.effort)
      const { sources } = animationProject(props.work.program)
      form.set(
        'project',
        JSON.stringify({
          prompt: props.work.prompt,
          files: sources.map(({ path, title, code }) => ({
            path,
            title,
            code,
          })),
        })
      )
      form.set(
        'video',
        props.video,
        props.video.type.includes('mp4') ? 'animation.mp4' : 'animation.webm'
      )
      const response = await api.post('/api/animation-gallery', form)
      return requireServerSuccess(response.data).data.id as number
    },
    onSuccess: (id) => {
      void client.invalidateQueries({ queryKey: ['animation-gallery'] })
      props.onSubmitted(id)
    },
  })
  return (
    <Dialog
      open
      title={t('Publish to gallery')}
      description={t(
        'An administrator will review your submission. Once approved, signed-in users can see the video, cover, settings, source code and prompt. Check for private information before submitting.'
      )}
      onOpenChange={(open) => {
        if (!open && !publish.isPending) props.onClose()
      }}
      contentClassName='sm:max-w-lg'
      showCloseButton={!publish.isPending}
      footer={
        <>
          <Button
            variant='outline'
            disabled={publish.isPending}
            onClick={props.onClose}
          >
            {t('Cancel')}
          </Button>
          <Button disabled={publish.isPending} onClick={() => publish.mutate()}>
            {publish.isPending ? t('Submitting…') : t('Submit for review')}
          </Button>
        </>
      }
    >
      <div className='flex flex-col gap-3'>
        <label className='space-y-1.5 text-sm font-medium'>
          <span>{t('Animation title')}</span>
          <Input
            placeholder={t('Optional')}
            maxLength={80}
            value={title}
            disabled={publish.isPending}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <video
          aria-label={t('Generated video')}
          className='aspect-video max-h-[38dvh] w-full rounded-lg bg-black object-contain'
          controls
          playsInline
          src={props.url}
        />
        <p className='text-muted-foreground text-xs'>
          {t(
            'The original high-quality local render is kept at its generated resolution and frame rate. Gallery cards use a separate small silent preview. Maximum size: 250 MiB.'
          )}
        </p>
        <AnimationSettings work={props.work} />
        {publish.isError ? (
          <p role='alert' className='text-destructive text-sm'>
            {getServerErrorMessage(
              publish.error,
              t('Could not publish the animation.')
            )}
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}
