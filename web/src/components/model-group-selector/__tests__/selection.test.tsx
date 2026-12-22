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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { ModelGroupSelector } from '../../model-group-selector'

test('distinguishes groups with identical prefixes and selects the full name by keyboard', async () => {
  const user = userEvent.setup()
  const onGroupChange = vi.fn()
  const names = ['A-CCMAX(特价高速通道一)', 'A-CCMAX(特价高速通道二)']
  render(
    <ModelGroupSelector
      groups={names.map((value) => ({ label: value, value }))}
      models={[{ label: 'GPT', value: 'gpt' }]}
      selectedModel='gpt'
      selectedGroup={names[0]}
      onGroupChange={onGroupChange}
      onModelChange={vi.fn()}
    />
  )
  const trigger = screen.getByRole('combobox')
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await user.click(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const current = await screen.findByRole('button', {
    name: names[0],
    pressed: true,
  })
  expect(current).toHaveClass('h-auto', 'min-h-8')
  const other = screen.getByRole('button', { name: names[1], pressed: false })
  expect(screen.getByText(names[1])).toHaveClass('wrap-anywhere')
  other.focus()
  await user.keyboard('{Enter}')
  expect(onGroupChange).toHaveBeenCalledExactlyOnceWith(names[1])
})
