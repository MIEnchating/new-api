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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { PromptInput, PromptInputTextarea } from '../prompt-input'

test('wraps unbroken prompt text with bounded vertical scrolling and submits the original value', async () => {
  const prompt =
    'https://example.com/very-long-unbroken-prompt-segment-without-whitespace-to-wrap-inside-the-playground-input'
  const onSubmit = vi.fn()
  const user = userEvent.setup()
  render(
    <PromptInput onSubmit={onSubmit}>
      <PromptInputTextarea aria-label='Prompt' className='min-h-20' />
    </PromptInput>
  )
  const input = screen.getByRole('textbox', { name: 'Prompt' })

  await user.click(input)
  await user.paste(prompt)

  expect(input).toHaveValue(prompt)
  expect(input).toHaveClass('break-all', 'max-h-48', 'overflow-y-auto')
  await user.keyboard('{Enter}')
  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledWith(
      { text: prompt, files: [] },
      expect.anything()
    )
  )
})

afterEach(() => vi.unstubAllGlobals())

test('keeps the draft and attachment for retry when reading the file fails', async () => {
  const file = new File(['hello'], 'message.txt', { type: 'text/plain' })
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error('File unavailable'))
    .mockResolvedValue({ blob: async () => file })
  vi.stubGlobal('fetch', read)
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:message'
      }
      static revokeObjectURL() {}
    }
  )
  const onSubmit = vi.fn()
  const onError = vi.fn()
  render(
    <PromptInput onSubmit={onSubmit} onError={onError}>
      <PromptInputTextarea />
    </PromptInput>
  )

  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [file] },
  })
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'Send this file' } })
  fireEvent.keyDown(input, { key: 'Enter' })

  await waitFor(() =>
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'file_read' })
    )
  )
  expect(onSubmit).not.toHaveBeenCalled()
  expect(input).toHaveValue('Send this file')

  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() => expect(input).toHaveValue(''))
  expect(onSubmit.mock.calls[0][0]).toEqual({
    text: 'Send this file',
    files: [
      {
        type: 'file',
        mediaType: 'text/plain',
        filename: 'message.txt',
        url: 'data:text/plain;base64,aGVsbG8=',
      },
    ],
  })
})
