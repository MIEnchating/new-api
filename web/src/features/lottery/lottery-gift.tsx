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
import { useId } from 'react'

import '@/styles/lottery.css'

export function LotteryGift(props: {
  drawing: boolean
  won: boolean
  revealed: boolean
}) {
  const id = useId()
  const paint = (name: string) => `url(#${id}-${name})`
  return (
    <svg
      viewBox='0 0 320 260'
      fill='none'
      aria-hidden='true'
      className='lottery-gift pointer-events-none relative w-full overflow-visible'
      data-drawing={props.drawing}
      data-open={props.revealed}
      data-won={props.won}
    >
      <defs>
        <linearGradient id={`${id}-blue`} x2='.66' y2='1'>
          <stop stopColor='#98e2ff' />
          <stop offset='.42' stopColor='#579aff' />
          <stop offset='1' stopColor='#3455ec' />
        </linearGradient>
        <linearGradient id={`${id}-side`} x2='.35' y2='1'>
          <stop stopColor='#395cec' />
          <stop offset='.55' stopColor='#2844cf' />
          <stop offset='1' stopColor='#5141db' />
        </linearGradient>
        <linearGradient id={`${id}-gold`} x2='.25' y2='1'>
          <stop stopColor='#ffad20' />
          <stop offset='.3' stopColor='#fff4a7' />
          <stop offset='.64' stopColor='#ffcf45' />
          <stop offset='1' stopColor='#ff9a16' />
        </linearGradient>
        <linearGradient id={`${id}-amber`} x2='1' y2='.4'>
          <stop stopColor='#d95b08' />
          <stop offset='.58' stopColor='#ffa21e' />
          <stop offset='1' stopColor='#ffd85d' />
        </linearGradient>
        <radialGradient id={`${id}-shadow`}>
          <stop stopColor='#3346c9' stopOpacity='.34' />
          <stop offset='1' stopColor='#4666ff' stopOpacity='0' />
        </radialGradient>
        <radialGradient id={`${id}-light`}>
          <stop stopColor='white' />
          <stop offset='.45' stopColor='#ffed87' stopOpacity='.85' />
          <stop offset='1' stopColor='#fff7be' stopOpacity='0' />
        </radialGradient>
        <path
          id={`${id}-spark`}
          d='M0 -12Q1 -1 10 0Q1 1 0 12Q-1 1 -10 0Q-1 -1 0 -12'
        />
        <g id={`${id}-coin`}>
          <circle cx='3' cy='3' r='20' fill={paint('amber')} />
          <circle
            r='20'
            fill={paint('gold')}
            stroke='#fff2ac'
            strokeWidth='1.5'
          />
          <circle
            r='15'
            fill={paint('amber')}
            stroke='#ffeb91'
            strokeWidth='1.5'
          />
          <path
            d='M0 -11L3 -4L11 -3L5 2L7 10L0 6L-7 10L-5 2L-11 -3L-3 -4Z'
            fill='#fff2a5'
          />
        </g>
      </defs>

      <ellipse cx='162' cy='232' rx='112' ry='18' fill={paint('shadow')} />
      <g className='lottery-gift-stars'>
        <use href={`#${id}-spark`} x='63' y='48' fill='#ffb328' />
        <use href={`#${id}-spark`} x='277' y='123' fill='#fff' />
        <use href={`#${id}-spark`} x='270' y='199' fill='#749bff' />
        <use href={`#${id}-spark`} x='45' y='157' fill='#fff' />
        <path
          d='M25 114l-6 -9m208 -79l6 -9m33 128l-7 5'
          stroke='#7192ff'
          strokeWidth='5'
          strokeLinecap='round'
        />
        <path
          d='M76 221l-7 7M293 80l6 4'
          stroke='#ffac32'
          strokeWidth='5'
          strokeLinecap='round'
        />
      </g>
      <g data-testid='lottery-prize-emblem' className='lottery-gift-box'>
        <g transform='rotate(-9 158 145)'>
          <path
            d='M66 105L143 71L252 90L177 129Z'
            fill={paint('side')}
            stroke='#95c0ff'
            strokeWidth='4'
          />
          {props.won && (
            <g className='lottery-gift-reward'>
              <ellipse
                cx='156'
                cy='90'
                rx='110'
                ry='76'
                fill={paint('light')}
              />
              <use
                href={`#${id}-coin`}
                transform='translate(162 78) scale(1.65)'
              />
            </g>
          )}
          <path
            d='M66 103L178 127V225L74 199Q66 197 66 189Z'
            fill={paint('blue')}
          />
          <path
            d='M177 127L252 88V177Q252 183 246 186L180 225H177Z'
            fill={paint('side')}
          />
          <path d='M108 112L135 118V214L108 208Z' fill={paint('gold')} />
          <path d='M206 111L223 102V199L206 210Z' fill={paint('amber')} />
          {!props.revealed && (
            <path
              d='M66 118L177 144L252 104V86L177 125L66 101Z'
              fill='#1a2194'
              opacity='.26'
            />
          )}
          <g className='lottery-gift-lid'>
            <path
              d='M57 85L140 48L259 69L178 113Z'
              fill='#9edbff'
              stroke='#d9f5ff'
              strokeWidth='2'
            />
            <path
              d='M57 85L178 111V141L60 114Q57 113 57 109Z'
              fill={paint('blue')}
            />
            <path
              d='M178 111L259 69V95Q259 99 255 101L178 141Z'
              fill={paint('side')}
            />
            <path
              d='M86 72L106 63L228 85V115L209 125V95Z'
              fill={paint('amber')}
            />
            <path d='M86 72L106 63L228 85L209 95Z' fill='#ffda59' />
            <path
              d='M103 95L185 56L212 61L133 101V131L103 124Z'
              fill={paint('gold')}
            />
            <path
              d='M59 86L178 112L258 70'
              stroke='white'
              strokeOpacity='.65'
              strokeWidth='2'
            />
            <path
              d='M157 79C122 84 77 60 102 30C121 9 152 43 157 79Z'
              fill={paint('gold')}
            />
            <path
              d='M151 74C126 73 94 59 107 45C118 34 140 52 151 74Z'
              fill={paint('amber')}
            />
            <path
              d='M153 78C159 33 207 3 218 39C228 68 183 80 153 78Z'
              fill={paint('gold')}
            />
            <path
              d='M160 74C175 53 211 31 214 48C218 62 181 75 160 74Z'
              fill={paint('amber')}
            />
            <rect
              x='143'
              y='59'
              width='27'
              height='24'
              rx='9'
              fill={paint('gold')}
            />
          </g>
        </g>
      </g>
      {!props.revealed && (
        <g>
          <use
            href={`#${id}-coin`}
            transform='translate(49 189) rotate(-32) scale(.72 .96)'
          />
          <use
            href={`#${id}-coin`}
            transform='translate(266 49) rotate(28) scale(.8 1.15)'
          />
        </g>
      )}
      {props.won && (
        <g className='lottery-gift-burst'>
          <use href={`#${id}-coin`} transform='translate(43 65) rotate(-35)' />
          <use href={`#${id}-coin`} transform='translate(275 36) rotate(35)' />
          <use
            href={`#${id}-spark`}
            transform='translate(295 110) scale(2)'
            fill='#ffba2c'
          />
          <use
            href={`#${id}-spark`}
            transform='translate(13 140) scale(2)'
            fill='#ffba2c'
          />
        </g>
      )}
    </svg>
  )
}
