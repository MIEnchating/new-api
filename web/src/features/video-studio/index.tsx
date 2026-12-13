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
import { useQuery } from '@tanstack/react-query'
import {
  ArrowDownToLine,
  Clapperboard,
  LoaderCircle,
  MonitorPlay,
  WandSparkles,
  VolumeX,
} from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  CodeBlock,
  CodeBlockCopyButton,
} from '@/components/ai-elements/code-block'
import { SectionPageLayout } from '@/components/layout'
import { ModelGroupSelector } from '@/components/model-group-selector'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { Textarea } from '@/components/ui/textarea'
import { handleServerError } from '@/lib/handle-server-error'

import {
  getUserGroups,
  getUserModels,
  sendChatCompletion,
} from '../playground/api'
import { SAMPLE_ANIMATION_CODE, VIDEO_SANDBOX_DOCUMENT } from './lib/sandbox'
import {
  ANIMATION_CODE_SYSTEM_PROMPT,
  DEFAULT_VIDEO_SPEC,
  MAX_VIDEO_BLOB_BYTES,
  parseAnimationCode,
  type VideoSpec,
} from './types'

const ANIMATION_CODE_ERROR_MESSAGES = new Set([
  'The generated animation code is too large.',
  'The generated animation must start with a valid video specification.',
  'The generated video specification is invalid.',
  'Video duration must be between 1 and 120 seconds.',
  'Video frame rate must be between 12 and 60 fps.',
  'Video dimensions exceed the supported size or pixel count.',
  'The generated animation code must define renderFrame(ctx, time, width, height).',
  'The rendered video exceeds the file size limit. Try a shorter duration or a smaller frame size.',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function VideoStudio() {
  const { t } = useTranslation()
  const canvasFrameRef = useRef<HTMLIFrameElement>(null)
  const generationAbortRef = useRef<AbortController | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const compileIdRef = useRef(0)
  const renderIdRef = useRef(0)
  const [selectedGroup, setSelectedGroup] = useState('')
  const [selectedModel, setSelectedModel] = useState('')
  const [prompt, setPrompt] = useState('')
  const [animationCode, setAnimationCode] = useState<string | null>(null)
  const [animationSpec, setAnimationSpec] = useState<VideoSpec | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [isRendering, setIsRendering] = useState(false)
  const [isSandboxReady, setIsSandboxReady] = useState(false)
  const [isPreviewReady, setIsPreviewReady] = useState(false)
  const [renderProgress, setRenderProgress] = useState(0)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [videoExtension, setVideoExtension] = useState('webm')
  const [errorMessage, setErrorMessage] = useState('')

  const groupsQuery = useQuery({
    queryKey: ['video-studio-groups'],
    queryFn: getUserGroups,
  })
  const groups = groupsQuery.data ?? []
  const effectiveGroup = groups.some((group) => group.value === selectedGroup)
    ? selectedGroup
    : (groups[0]?.value ?? '')
  const modelsQuery = useQuery({
    queryKey: ['video-studio-models', effectiveGroup],
    queryFn: () => getUserModels(effectiveGroup),
    enabled: effectiveGroup !== '',
  })
  const models = modelsQuery.data ?? []
  const effectiveModel = models.some((model) => model.value === selectedModel)
    ? selectedModel
    : (models[0]?.value ?? '')

  useEffect(() => {
    if (!isSandboxReady) return
    const compileId = ++compileIdRef.current
    setIsPreviewReady(false)
    canvasFrameRef.current?.contentWindow?.postMessage(
      {
        source: 'video-studio',
        type: 'compile',
        compileId,
        code: animationCode ?? SAMPLE_ANIMATION_CODE,
        spec: animationSpec ?? DEFAULT_VIDEO_SPEC,
      },
      '*'
    )
  }, [animationCode, animationSpec, isSandboxReady])

  useEffect(() => {
    const handleSandboxMessage = (event: MessageEvent<unknown>) => {
      if (
        event.source !== canvasFrameRef.current?.contentWindow ||
        event.origin !== 'null' ||
        !isRecord(event.data) ||
        event.data.source !== 'video-studio-sandbox' ||
        typeof event.data.type !== 'string'
      ) {
        return
      }

      const message = event.data
      if (message.type === 'ready') {
        setIsSandboxReady(true)
        return
      }

      if (message.type === 'unsupported') {
        setErrorMessage(
          t('This browser does not support the isolated animation preview.')
        )
        return
      }

      if (message.type === 'preview-ready') {
        if (message.compileId !== compileIdRef.current) return
        setIsPreviewReady(true)
        return
      }

      if (message.type === 'preview-error') {
        if (message.compileId !== compileIdRef.current) return
        setIsPreviewReady(false)
        setIsRendering(false)
        setErrorMessage(t('Animation preview failed. Try a simpler prompt.'))
        return
      }

      if (message.type === 'render-started') {
        if (message.renderId !== renderIdRef.current) return
        setIsRendering(true)
        return
      }

      if (message.type === 'render-progress') {
        if (message.renderId !== renderIdRef.current) return
        if (
          typeof message.progress === 'number' &&
          Number.isFinite(message.progress)
        ) {
          setRenderProgress(
            Math.max(0, Math.min(100, Math.floor(message.progress)))
          )
        }
        return
      }

      if (message.type === 'render-error') {
        if (message.renderId !== renderIdRef.current) return
        setIsRendering(false)
        setIsPreviewReady(false)
        if (message.reason === 'recording-unsupported') {
          setErrorMessage(t('This browser does not support video recording.'))
        } else if (message.reason === 'frame-timeout') {
          setErrorMessage(
            t(
              'An animation frame took too long. Simplify the idea and try again.'
            )
          )
        } else if (message.reason === 'output-too-large') {
          setErrorMessage(
            t(
              'The rendered video exceeds the file size limit. Try a shorter duration or a smaller frame size.'
            )
          )
        } else {
          setErrorMessage(t('Video rendering failed. Please try again.'))
        }
        return
      }

      if (message.type === 'render-complete') {
        if (message.renderId !== renderIdRef.current) return
        setIsRendering(false)
        const blob = message.blob
        if (
          !(blob instanceof Blob) ||
          blob.size === 0 ||
          blob.size > MAX_VIDEO_BLOB_BYTES ||
          (!blob.type.startsWith('video/mp4') &&
            !blob.type.startsWith('video/webm'))
        ) {
          setErrorMessage(t('Video rendering did not produce a usable file.'))
          return
        }

        const url = URL.createObjectURL(blob)
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = url
        setIsSandboxReady(false)
        setIsPreviewReady(false)
        setVideoUrl(url)
        setVideoExtension(blob.type.includes('mp4') ? 'mp4' : 'webm')
        setRenderProgress(100)
        setErrorMessage('')
      }
    }

    window.addEventListener('message', handleSandboxMessage)
    return () => window.removeEventListener('message', handleSandboxMessage)
  }, [t])

  useEffect(
    () => () => {
      generationAbortRef.current?.abort()
      canvasFrameRef.current?.contentWindow?.postMessage(
        { source: 'video-studio', type: 'dispose' },
        '*'
      )
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    },
    []
  )

  const handleGenerate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!prompt.trim() || !effectiveModel || !effectiveGroup) return

    generationAbortRef.current?.abort()
    const abortController = new AbortController()
    generationAbortRef.current = abortController
    setIsGenerating(true)
    setErrorMessage('')

    try {
      const response = await sendChatCompletion(
        {
          model: effectiveModel,
          group: effectiveGroup,
          stream: false,
          max_tokens: 3500,
          temperature: 0.85,
          messages: [
            { role: 'system', content: ANIMATION_CODE_SYSTEM_PROMPT },
            { role: 'user', content: prompt.trim() },
          ],
        },
        abortController.signal
      )
      const content = response.choices[0]?.message?.content
      if (!content) {
        throw new Error('The selected model returned an empty response.')
      }

      const program = parseAnimationCode(content)
      if (abortController.signal.aborted) return
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
      setIsPreviewReady(false)
      setVideoUrl(null)
      setRenderProgress(0)
      setAnimationCode(program.code)
      setAnimationSpec(program.spec)
    } catch (error) {
      if (abortController.signal.aborted) return
      const message = error instanceof Error ? error.message : ''
      if (ANIMATION_CODE_ERROR_MESSAGES.has(message)) {
        setErrorMessage(t(message))
      } else {
        handleServerError(error, t('Animation code generation failed.'))
        setErrorMessage(t('Animation code generation failed.'))
      }
    } finally {
      if (generationAbortRef.current === abortController) {
        generationAbortRef.current = null
        setIsGenerating(false)
      }
    }
  }

  const handleSubmitExample = () => {
    setPrompt(
      t(
        'A luminous idea transforms into a precise chrome sculpture, with electric-blue light trails, soft violet particles, and a confident cinematic finish.'
      )
    )
  }

  const handleRender = () => {
    if (!isPreviewReady || !canvasFrameRef.current?.contentWindow) {
      setErrorMessage(t('Wait for the animation preview to finish loading.'))
      return
    }
    const renderId = ++renderIdRef.current
    setIsRendering(true)
    setRenderProgress(0)
    setErrorMessage('')
    canvasFrameRef.current.contentWindow.postMessage(
      { source: 'video-studio', type: 'render', renderId },
      '*'
    )
  }

  const handleDownload = () => {
    if (!videoUrl) return
    const anchor = document.createElement('a')
    anchor.href = videoUrl
    anchor.download = `new-api-motion-${Date.now()}.${videoExtension}`
    anchor.click()
  }

  const loadingModels = groupsQuery.isLoading || modelsQuery.isLoading
  const canGenerate = Boolean(prompt.trim() && effectiveModel && effectiveGroup)
  const previewSpec = animationSpec ?? DEFAULT_VIDEO_SPEC
  const aspectRatio = `${previewSpec.width} / ${previewSpec.height}`

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Video Studio')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='mx-auto flex w-full max-w-7xl flex-col gap-4'>
          <p className='text-muted-foreground text-sm leading-relaxed'>
            {t(
              'Describe what you want to see. Your selected text model writes animation code that runs here for preview and download.'
            )}
          </p>
          <div className='grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(320px,0.8fr)_minmax(0,1.2fr)] xl:gap-5'>
            <Card className='min-w-0'>
              <CardHeader>
                <CardTitle className='flex items-center gap-2'>
                  <WandSparkles
                    aria-hidden='true'
                    className='text-primary size-4'
                  />
                  {t('Create your video')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <form className='flex flex-col gap-4' onSubmit={handleGenerate}>
                  <div className='flex flex-col gap-2'>
                    <label
                      className='text-sm font-medium'
                      htmlFor='video-studio-prompt'
                    >
                      {t('What should the video show?')}
                    </label>
                    <Textarea
                      className='min-h-32 resize-y px-3 py-2.5 leading-relaxed lg:min-h-44'
                      id='video-studio-prompt'
                      maxLength={1000}
                      onChange={(event) => setPrompt(event.currentTarget.value)}
                      placeholder={t(
                        'Describe the subject, style, motion, format, or duration you want…'
                      )}
                      rows={6}
                      value={prompt}
                    />
                    <div className='text-muted-foreground flex items-center justify-between text-xs'>
                      <Button
                        variant='link'
                        size='xs'
                        className='px-0'
                        onClick={handleSubmitExample}
                        type='button'
                      >
                        {t('Try an example')}
                      </Button>
                      <span>
                        {t('{{count}} / {{max}}', {
                          count: prompt.length,
                          max: 1000,
                        })}
                      </span>
                    </div>
                  </div>

                  <div className='flex flex-col gap-2'>
                    <span className='text-sm font-medium'>
                      {t('Text model')}
                    </span>
                    <ModelGroupSelector
                      className='h-10 w-full max-w-none justify-between'
                      disabled={
                        loadingModels ||
                        models.length === 0 ||
                        isGenerating ||
                        isRendering
                      }
                      groups={groups}
                      models={models}
                      onGroupChange={setSelectedGroup}
                      onModelChange={setSelectedModel}
                      selectedGroup={effectiveGroup}
                      selectedModel={effectiveModel}
                    />
                    {groupsQuery.isError || modelsQuery.isError ? (
                      <p className='text-destructive text-xs' role='alert'>
                        {t(
                          'Could not load the available models. Refresh and try again.'
                        )}
                      </p>
                    ) : null}
                    {!loadingModels &&
                    models.length === 0 &&
                    !modelsQuery.isError ? (
                      <p className='text-muted-foreground text-xs'>
                        {t('No text models are available.')}
                      </p>
                    ) : null}
                  </div>

                  <div className='bg-muted/45 text-muted-foreground rounded-lg px-3 py-2.5 text-xs leading-relaxed'>
                    {t(
                      'Your prompt goes to the selected model and uses its usual model billing. Code runs in a restricted sandbox with network access blocked. The video is rendered on your device and stays local.'
                    )}
                  </div>

                  <Button
                    className='h-10 w-full gap-2'
                    disabled={!canGenerate || isGenerating || isRendering}
                    type='submit'
                  >
                    {isGenerating ? (
                      <LoaderCircle
                        aria-hidden='true'
                        className='size-4 animate-spin'
                      />
                    ) : (
                      <MonitorPlay aria-hidden='true' className='size-4' />
                    )}
                    {isGenerating
                      ? t('Generating preview…')
                      : t('Generate preview')}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card className='min-w-0'>
              <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
                <CardTitle className='flex items-center gap-2'>
                  <Clapperboard
                    aria-hidden='true'
                    className='text-primary size-4'
                  />
                  {t('Preview')}
                </CardTitle>
                <div className='flex flex-wrap items-center gap-2'>
                  <Badge variant='secondary'>
                    {animationCode
                      ? t('Your animation')
                      : t('Sample animation preview')}
                  </Badge>
                  <Badge className='gap-1' variant='outline'>
                    <VolumeX aria-hidden='true' className='size-3' />
                    {t('No audio track')}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className='flex flex-col gap-4'>
                <div className='overflow-hidden rounded-lg bg-black'>
                  {videoUrl ? (
                    <video
                      aria-label={t('Generated video')}
                      className='block max-h-[70vh] w-full object-contain'
                      controls
                      playsInline
                      src={videoUrl}
                      style={{ aspectRatio }}
                    />
                  ) : (
                    <iframe
                      aria-label={t('Animated storyboard preview')}
                      className='block max-h-[70vh] w-full border-0'
                      ref={canvasFrameRef}
                      referrerPolicy='no-referrer'
                      sandbox='allow-scripts'
                      srcDoc={VIDEO_SANDBOX_DOCUMENT}
                      style={{ aspectRatio }}
                      title={t('Animated storyboard preview')}
                    />
                  )}
                </div>

                {errorMessage ? (
                  <p className='text-destructive text-sm' role='alert'>
                    {errorMessage}
                  </p>
                ) : null}

                {isRendering ? (
                  <div className='flex flex-col gap-2' aria-live='polite'>
                    <div className='text-muted-foreground flex justify-between text-xs'>
                      <span>{t('Rendering video locally…')}</span>
                      <span>{renderProgress}%</span>
                    </div>
                    <Progress
                      aria-label={t('Video creation progress')}
                      className='gap-0'
                      value={renderProgress}
                    />
                  </div>
                ) : null}

                <div className='flex flex-col gap-3 border-t pt-3 sm:flex-row sm:items-center sm:justify-between'>
                  <div className='flex flex-wrap items-center gap-x-3 gap-y-1.5'>
                    {animationSpec ? (
                      <>
                        <Badge className='font-normal' variant='outline'>
                          {t('{{duration}} sec', {
                            duration: previewSpec.durationSeconds,
                          })}
                        </Badge>
                        <Badge className='font-normal' variant='outline'>
                          {t('{{fps}} fps', { fps: previewSpec.fps })}
                        </Badge>
                        <Badge className='font-normal' variant='outline'>
                          {t('{{width}} × {{height}}', {
                            width: previewSpec.width,
                            height: previewSpec.height,
                          })}
                        </Badge>
                      </>
                    ) : (
                      <p className='text-muted-foreground text-xs'>
                        {t('Generated video settings follow your prompt.')}
                      </p>
                    )}
                  </div>
                  {videoUrl ? (
                    <Button
                      className='gap-2 max-sm:w-full'
                      onClick={handleDownload}
                      type='button'
                    >
                      <ArrowDownToLine aria-hidden='true' className='size-4' />
                      {t('Download {{extension}} video', {
                        extension: videoExtension.toUpperCase(),
                      })}
                    </Button>
                  ) : null}
                  {animationCode && !videoUrl ? (
                    <Button
                      className='gap-2 max-sm:w-full'
                      disabled={!isPreviewReady || isGenerating || isRendering}
                      onClick={handleRender}
                      type='button'
                    >
                      <Clapperboard aria-hidden='true' className='size-4' />
                      {isRendering
                        ? t('Rendering video…')
                        : t('Generate video')}
                    </Button>
                  ) : null}
                </div>

                {animationCode ? (
                  <Collapsible className='border-t pt-3'>
                    <CollapsibleTrigger className='text-sm font-medium underline-offset-4 hover:underline'>
                      {t('Show generated code')}
                    </CollapsibleTrigger>
                    <CollapsibleContent className='mt-3'>
                      <CodeBlock
                        code={animationCode}
                        defaultCollapsed
                        filename='animation.js'
                        language='javascript'
                        maxExpandedLines={40}
                        showLineNumbers
                        showToolbar
                        title={t('Generated animation code')}
                      >
                        <CodeBlockCopyButton />
                      </CodeBlock>
                    </CollapsibleContent>
                  </Collapsible>
                ) : null}
              </CardContent>
            </Card>
          </div>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
