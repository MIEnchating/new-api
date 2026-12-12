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
import type { LotteryPrize } from './types'

export function lotteryOdds(prizes: LotteryPrize[], limit: number) {
  let grandPrize: LotteryPrize | undefined
  for (const prize of prizes) {
    if (prize.probability > 0 && prize.amount > (grandPrize?.amount ?? 0)) {
      grandPrize = prize
    }
  }
  const grandPrizeTypes = new Set(
    prizes
      .filter(
        (prize) => prize.probability > 0 && prize.amount === grandPrize?.amount
      )
      .map((prize) => prize.type)
  )
  const base = prizes.map((prize) => prize.probability / 100)
  if (!grandPrize || limit <= 0) {
    return { grandPrize, grandPrizeTypes, longRun: base }
  }

  // A cycle ends at the first top-tier win or at the guarantee. The last
  // slot is reached with probability miss^(limit - 1) once per cycle.
  const miss =
    prizes.reduce(
      (sum, prize) =>
        grandPrizeTypes.has(prize.type) ? sum : sum + prize.probability,
      0
    ) / 100
  let cycleLength = 1
  let reachLast = 1
  for (let i = 1; i < limit; i++) {
    reachLast *= miss
    cycleLength += reachLast
  }
  const lastSlotShare = reachLast / cycleLength
  // As in drawLotteriesAt, natural ties keep their type. Only lower
  // outcomes are upgraded to the first eligible top prize.
  const longRun = prizes.map((prize, index) => {
    if (prize === grandPrize) return base[index] + miss * lastSlotShare
    if (grandPrizeTypes.has(prize.type)) return base[index]
    return base[index] * (1 - lastSlotShare)
  })
  return { grandPrize, grandPrizeTypes, longRun }
}
