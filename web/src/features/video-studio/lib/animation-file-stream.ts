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
const openTag = '<think>'
const closeTag = '</think>'

// Some relay channels wrap reasoning in the first content deltas. Only
// recognize leading blocks: tags inside a JavaScript string are literal.
export class AnimationFileStream {
  source = ''
  private reasoning = 0
  private thinking = false
  private pending = ''

  get received() {
    return { reasoning: this.reasoning, content: this.source.length }
  }

  append(type: 'reasoning' | 'content', chunk: string) {
    if (type === 'reasoning') {
      this.reasoning += chunk.length
      return
    }
    if (this.source) {
      this.source += chunk
      return
    }

    let text = this.pending + chunk
    this.pending = ''
    while (text) {
      if (!this.thinking) {
        text = text.trimStart()
        if (text.length < openTag.length && openTag.startsWith(text)) {
          this.pending = text
          return
        }
        if (!text.startsWith(openTag)) {
          this.source = text
          return
        }
        this.thinking = true
        text = text.slice(openTag.length)
      }

      const end = text.indexOf(closeTag)
      if (end < 0) {
        // Retain only a possible split closing tag, never the reasoning text.
        const start = text.lastIndexOf('<')
        if (start >= 0 && closeTag.startsWith(text.slice(start))) {
          this.pending = text.slice(start)
        }
        this.reasoning += text.length - this.pending.length
        return
      }
      this.reasoning += end
      this.thinking = false
      text = text.slice(end + closeTag.length)
    }
  }
}
