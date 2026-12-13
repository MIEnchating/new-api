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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'

import { VideoStudio } from '../index'

const playgroundApi = vi.hoisted(() => ({
  getUserGroups: vi.fn(),
  getUserModels: vi.fn(),
  sendChatCompletion: vi.fn(),
}))

vi.mock('../../playground/api', () => playgroundApi)
vi.mock('@/components/model-group-selector', () => ({
  ModelGroupSelector: () => <div aria-label='Selected model' role='group' />,
}))

beforeEach(() => {
  playgroundApi.getUserGroups.mockResolvedValue([
    { label: 'default', value: 'default', ratio: 1 },
  ])
  playgroundApi.getUserModels.mockResolvedValue([
    { label: 'claude-opus-5-5', value: 'claude-opus-5-5' },
  ])
  playgroundApi.sendChatCompletion.mockResolvedValue({
    choices: [
      {
        message: {
          content:
            '// video-spec: {"durationSeconds":8,"fps":30,"width":1280,"height":720}\nfunction renderFrame(ctx, time, width, height) { ctx.fillRect(0, 0, width, height); }',
        },
      },
    ],
  })
})

function renderStudio() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <VideoStudio />
    </QueryClientProvider>
  )
}

it('sends the prompt to the selected text model and uses a sandboxed preview frame', async () => {
  const user = userEvent.setup()
  renderStudio()

  expect(
    screen.queryByRole('button', { name: 'Generate video' })
  ).not.toBeInTheDocument()

  expect(
    screen.getByText('Generated video settings follow your prompt.')
  ).toBeVisible()
  const prompt = await screen.findByRole('textbox', {
    name: 'What should the video show?',
  })
  expect(prompt).toHaveClass('min-h-32', 'lg:min-h-44')
  await user.type(prompt, 'A silver shape unfolds into a luminous flower.')

  const previewFrame = screen.getByTitle(
    'Animated storyboard preview'
  ) as HTMLIFrameElement
  expect(previewFrame).toHaveAttribute('sandbox', 'allow-scripts')
  expect(previewFrame.getAttribute('srcdoc')).toContain("connect-src 'none'")

  await user.click(screen.getByRole('button', { name: 'Generate preview' }))

  await waitFor(() => {
    expect(playgroundApi.sendChatCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'claude-opus-5-5',
        group: 'default',
        stream: false,
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            content: 'A silver shape unfolds into a luminous flower.',
          }),
        ]),
      }),
      expect.any(AbortSignal)
    )
  })

  const systemPrompt =
    playgroundApi.sendChatCompletion.mock.calls[0][0].messages[0].content
  expect(systemPrompt).toContain(
    'Do not assume a motion-graphics portfolio style or any other aesthetic'
  )
  expect(systemPrompt).not.toContain('15-second')

  expect(await screen.findByText('Your animation')).toBeVisible()
  expect(
    await screen.findByRole('button', { name: 'Generate video' })
  ).toBeVisible()
  expect(
    screen.queryByText('Generated video settings follow your prompt.')
  ).not.toBeInTheDocument()
})

it('replaces the preview with one playable file and restores the preview on a new generation', async () => {
  const user = userEvent.setup()
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:studio-file')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  renderStudio()
  await user.click(screen.getByRole('button', { name: 'Try an example' }))
  const generate = screen.getByRole('button', { name: 'Generate preview' })
  await waitFor(() => expect(generate).toBeEnabled())
  await user.click(generate)
  const create = await screen.findByRole('button', {
    name: 'Generate video',
  })
  expect(create).toBeDisabled()
  const frame = screen.getByTitle(
    'Animated storyboard preview'
  ) as HTMLIFrameElement
  const send = (data: Record<string, unknown>) => {
    fireEvent(
      window,
      new MessageEvent('message', {
        origin: 'null',
        source: frame.contentWindow,
        data: { source: 'video-studio-sandbox', ...data },
      })
    )
  }
  send({ type: 'ready' })
  send({ type: 'preview-ready', compileId: 1 })
  await user.click(create)
  send({ type: 'render-progress', renderId: 1, progress: 50 })
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
  send({
    type: 'render-complete',
    renderId: 1,
    blob: new Blob(['video'], { type: 'video/mp4' }),
  })
  expect(screen.getByLabelText('Generated video')).toHaveAttribute(
    'src',
    'blob:studio-file'
  )
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  expect(
    screen.queryByTitle('Animated storyboard preview')
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Generate video' })
  ).not.toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Download MP4 video' })
  ).toBeEnabled()

  await user.click(generate)
  expect(await screen.findByTitle('Animated storyboard preview')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Generate video' })).toBeDisabled()
  expect(revoke).toHaveBeenCalledWith('blob:studio-file')
})

it('keeps a generation error visible after the preview reports readiness', async () => {
  const user = userEvent.setup()
  playgroundApi.sendChatCompletion.mockRejectedValueOnce(new Error('network'))
  renderStudio()

  await user.type(
    await screen.findByRole('textbox', { name: 'What should the video show?' }),
    'A short paper-cut animation.'
  )
  await user.click(screen.getByRole('button', { name: 'Generate preview' }))

  const error = await screen.findByRole('alert')
  expect(error).toHaveTextContent('Animation code generation failed.')

  const previewFrame = screen.getByTitle(
    'Animated storyboard preview'
  ) as HTMLIFrameElement
  window.dispatchEvent(
    new MessageEvent('message', {
      origin: 'null',
      source: previewFrame.contentWindow,
      data: {
        source: 'video-studio-sandbox',
        type: 'preview-ready',
        compileId: 0,
      },
    })
  )

  expect(error).toHaveTextContent('Animation code generation failed.')
})
