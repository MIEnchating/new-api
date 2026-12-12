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
import Claude from '@lobehub/icons/es/Claude/components/Color.js'
import DeepSeek from '@lobehub/icons/es/DeepSeek/components/Color.js'
import Gemini from '@lobehub/icons/es/Gemini/components/Color.js'
import Meta from '@lobehub/icons/es/Meta/components/Color.js'
import OpenAI from '@lobehub/icons/es/OpenAI/components/Mono.js'
import Qwen from '@lobehub/icons/es/Qwen/components/Color.js'

export const modelProviders = [
  { name: 'OpenAI', Icon: OpenAI, protocol: 'openai' },
  { name: 'Claude', Icon: Claude, protocol: 'claude' },
  { name: 'Gemini', Icon: Gemini, protocol: 'gemini' },
  { name: 'DeepSeek', Icon: DeepSeek, protocol: 'openai' },
  { name: 'Qwen', Icon: Qwen, protocol: 'openai' },
  { name: 'Llama', Icon: Meta, protocol: 'openai' },
] as const
