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
import type { HomeTemplate } from '../constants'
import type { modelProviders } from '../model-providers'

type Point = readonly [x: number, y: number]
type Route = readonly [x: number, y: number, pathToNode: string]
type Diagram = {
  hub: Point
  routes: Record<(typeof modelProviders)[number]['name'], Route>
}

// Coordinates share a 600 × 440 canvas. Orbit uses a shallower 600 × 128 sky.
export const gatewayRoutes: Record<
  Exclude<HomeTemplate, 'original'>,
  Diagram
> = {
  atlas: {
    hub: [300, 220],
    routes: {
      OpenAI: [170, 48, 'Q170 196'],
      Claude: [446, 69, 'Q446 190'],
      Gemini: [522, 240, 'Q445 284'],
      DeepSeek: [423, 390, 'Q284 390'],
      Qwen: [146, 368, 'Q146 228'],
      Llama: [78, 199, 'Q170 168'],
    },
  },
  aurora: {
    hub: [223, 220],
    routes: {
      OpenAI: [512, 42, 'H303 C394 220 328 42'],
      Claude: [512, 113, 'H303 C377 220 338 113'],
      Gemini: [512, 184, 'H303 C358 220 358 184'],
      DeepSeek: [512, 256, 'H303 C358 220 358 256'],
      Qwen: [512, 327, 'H303 C377 220 338 327'],
      Llama: [512, 398, 'H303 C394 220 328 398'],
    },
  },
  cobalt: {
    hub: [300, 220],
    routes: {
      OpenAI: [93, 75, 'L150 145 V107 L'],
      Claude: [81, 220, 'L191 280 H168 L'],
      Gemini: [135, 380, 'L211 270 V339 L'],
      DeepSeek: [474, 60, 'L398 168 V101 L'],
      Qwen: [518, 208, 'L402 264 H437 L'],
      Llama: [506, 360, 'L446 299 V329 L'],
    },
  },
  papaya: {
    hub: [300, 220],
    routes: {
      OpenAI: [137, 65, 'Q35 243'],
      Claude: [445, 58, 'Q555 124'],
      Gemini: [516, 184, 'Q493 354'],
      DeepSeek: [456, 369, 'Q289 385'],
      Qwen: [177, 386, 'Q347 455'],
      Llama: [79, 246, 'Q120 76'],
    },
  },
  orbit: {
    hub: [300, 96],
    routes: {
      OpenAI: [50, 92, 'Q164 64'],
      Claude: [137, 58, 'Q208 58'],
      Gemini: [235, 35, 'Q247 84'],
      DeepSeek: [365, 35, 'Q353 84'],
      Qwen: [463, 58, 'Q392 58'],
      Llama: [550, 92, 'Q436 64'],
    },
  },
  studio: {
    hub: [300, 168],
    routes: {
      OpenAI: [70, 380, 'V298 Q300 320 278 320 H92 Q70 320 70 342 L'],
      Claude: [162, 380, 'V298 Q300 320 278 320 H184 Q162 320 162 342 L'],
      Gemini: [254, 380, 'V298 Q300 320 278 320 H276 Q254 320 254 342 L'],
      DeepSeek: [346, 380, 'V298 Q300 320 322 320 H324 Q346 320 346 342 L'],
      Qwen: [438, 380, 'V298 Q300 320 322 320 H416 Q438 320 438 342 L'],
      Llama: [530, 380, 'V298 Q300 320 322 320 H508 Q530 320 530 342 L'],
    },
  },
  prism: {
    hub: [300, 220],
    routes: {
      OpenAI: [300, 37, 'L'],
      Claude: [514, 119, 'L'],
      Gemini: [514, 321, 'L'],
      DeepSeek: [300, 403, 'L'],
      Qwen: [86, 321, 'L'],
      Llama: [86, 119, 'L'],
    },
  },
}
