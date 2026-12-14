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

// The 30-second ECLIPSE demo runs in the same worker as user projects.
// Smaller procedural textures and particle counts keep the preview lightweight.
export const SAMPLE_ANIMATION_CODE = `function renderFrame(ctx, time, width, height) {
  const t = time,
    PI = Math.PI,
    T = 2 * PI,
    { sin, cos, sqrt, pow, exp, abs, max, min, floor } = Math
  const sat = (x) => min(1, max(0, x)),
    ease = (x) => sat(x) ** 2 * (3 - 2 * sat(x)),
    S = (a, b, x = t) => ease((x - a) / (b - a))
  const rand = (i) => {
    let v = Math.imul(i + 5491, 0x45d9f3b)
    v = Math.imul(v ^ (v >>> 16), 0x45d9f3b)
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296
  }
  const noise = (x, y) => {
    let i = floor(x),
      j = floor(y) * 2053 + i,
      u = ease(x - i),
      v = ease(y - floor(y))
    return (
      (1 - v) * (rand(j) * (1 - u) + rand(j + 1) * u) +
      v * (rand(j + 2053) * (1 - u) + rand(j + 2054) * u)
    )
  }
  function fb(x, y, n = 6) {
    let f = 0,
      w = 0.55
    for (let k = 0; k < n; k++) {
      f += w * noise(x, y)
      let a = x * 1.82 + y * 0.95
      y = y * 1.82 - x * 0.95
      x = a
      w *= 0.5
    }
    return f
  }
  const cache = renderFrame.cache || (renderFrame.cache = {})
  let c = ctx
  function tex(key, w, h, draw) {
    if (cache[key]) return cache[key]
    const img = new OffscreenCanvas(w, h),
      prev = c
    c = img.getContext('2d')
    draw(w, h)
    c = prev
    cache[key] = img
    return img
  }
  function grad(g, colors) {
    colors.forEach((a, i) => g.addColorStop(i / (colors.length - 1), a))
    return g
  }
  const linear = (x, y, u, v, ...colors) =>
    grad(c.createLinearGradient(x, y, u, v), colors)
  const rect = (x, y, w, h, col) => {
    c.fillStyle = col
    c.fillRect(x, y, w, h)
  }
  function circle(x, y, r, col) {
    c.fillStyle = col
    c.beginPath()
    c.arc(x, y, r, 0, T)
    c.fill()
  }
  const line = (x, y, u, v, col, w = 1) => {
    c.strokeStyle = col
    c.lineWidth = w
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(u, v)
    c.stroke()
  }
  function ellipse(x, y, w, h, col, l = 1, a = 0, b = 0, d = T) {
    c.strokeStyle = col
    c.lineWidth = l
    c.beginPath()
    c.ellipse(x, y, w, h, a, b, d)
    c.stroke()
  }
  function glow(x, y, w, h, col, p = 1) {
    if (p <= 0) return
    let spr = tex('light' + col, 256, 256, () => {
      let g = c.createRadialGradient(128, 128, 0, 128, 128, 128)
      for (let [f, a] of [
        [0, 'ff'],
        [0.1, 'c0'],
        [0.28, '62'],
        [0.5, '24'],
        [0.8, '06'],
        [1, '00'],
      ])
        g.addColorStop(f, col + a)
      rect(0, 0, 256, 256, g)
    })
    let alpha = c.globalAlpha
    c.globalAlpha = alpha * sat(p)
    c.drawImage(spr, x - w, y - h, w * 2, h * 2)
    c.globalAlpha = alpha
  }
  const cold = '#30adff',
    ice = '#96ffff',
    sun = '#ff7023',
    gold = '#ffb14e',
    white = '#fff6de'
  const add = () => (c.globalCompositeOperation = 'lighter'),
    normal = () => (c.globalCompositeOperation = 'source-over')
  function flare(x, y, k, hot = true) {
    if (k <= 0.001) return
    c.save()
    add()
    c.translate(x, y)
    c.scale(k, k)
    const a = hot ? sun : cold,
      b = hot ? gold : ice
    glow(0, 0, 460, 290, a, 0.58)
    glow(0, 0, 1000, 23, a, 0.7)
    glow(0, 0, 750, 3.5, b)
    glow(0, 0, 156, 115, b)
    glow(0, 0, 90, 70, white)
    glow(0, 0, 180, 10, white)
    c.rotate(-0.65)
    glow(0, 0, 4, 135, white, 0.64)
    glow(0, 0, 170, 3, white, 0.58)
    c.restore()
  }
  function cosmos(hot, zoom, theta, dx = 0, dy = 0) {
    const sky = tex(hot ? 'dust' : 'ice', 640, 480, (w, h) => {
      let img = c.createImageData(w, h),
        data = img.data
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let u = x / w,
            v = y / h,
            m = fb(u * 5, v * 4, 4),
            q = fb(u * 8 + m * 2, v * 8 - m, 6)
          let f = abs(v - 0.52 + (u - 0.5) * 0.45 + 0.46 * (q - 0.53))
          let s = pow(max(0, 1 - f * 3.2), 3) * (0.13 + q * q * 1.7) * (0.3 + m)
          let r = s * (hot ? 121 : 23),
            g = s * (hot ? 48 : 86),
            b = s * (hot ? 23 : 148)
          const haze = pow(q, 4) * (1.3 - 0.7 * u)
          let i = 4 * (y * w + x)
          data[i] = 4 + r + haze * 24
          data[i + 1] = 6 + g + haze * 43
          data[i + 2] = 14 + b + haze * 69
          data[i + 3] = 255
        }
      c.putImageData(img, 0, 0)
      add()
      for (let i = 0; i < 4500; i++) {
        let x = rand(i * 3) * w,
          y = rand(i * 3 + 1) * h,
          z = rand(i * 3 + 2) ** 8
        c.globalAlpha = 0.24 + 0.75 * z
        rect(x, y, 0.3 + z, 0.38 + z, i % 4 ? '#b3d7ff' : '#ffd9ac')
        if (z > 0.92) glow(x, y, 3 + z, 3 + z, i % 4 ? cold : gold, 0.75)
      }
    })
    c.save()
    c.translate(dx, dy)
    c.rotate(theta)
    c.scale(zoom, zoom)
    c.drawImage(sky, -1260, -945, 2520, 1890)
    c.restore()
    c.save()
    add()
    for (let i = 0; i < 135; i++) {
      let x = (rand(i * 197) - 0.5) * 2050 * zoom + dx,
        y = (rand(i * 47) - 0.5) * 1200 * zoom + dy
      let k = rand(i * 89 + 6) ** 3 * (0.72 + 0.28 * sin(t * 2 + i))
      circle(x, y, k * 1.7, '#e0f5ff')
      if (k > 0.4) {
        glow(x, y, 12 * k, 12 * k, cold, 0.8)
        glow(x, y, 23 * k, 1.4, ice, 0.65)
      }
    }
    c.restore()
  }
  function corona(x, y, r, hot, a, light) {
    let suntex = tex('corona' + hot, 1250, 1250, (w, h) => {
      c.translate(625, 625)
      add()
      let g = c.createRadialGradient(0, 0, 294, 0, 0, 625)
      for (let [u, col] of [
        [0, '#fffced'],
        [0.021, hot ? '#ffcf83' : '#a2f6ff'],
        [0.05, hot ? '#ff7929' : '#3695ef'],
        [0.14, hot ? '#dd410d' : '#14449e'],
        [0.4, hot ? '#a4210439' : '#07174b77'],
        [1, '#00000000'],
      ])
        g.addColorStop(u, col)
      circle(0, 0, 625, g)
      for (let i = 0; i < 3600; i++) {
        let a = (i * T) / 3600,
          z = fb(6 * cos(a) + 40, 6 * sin(a) + 70, 5)
        let d = 18 + pow(z, 3) * 420 * rand(i + 484)
        c.globalAlpha = 0.06 + rand(6 * i) * 0.21
        line(
          291 * cos(a),
          291 * sin(a),
          (300 + d) * cos(a + 0.012 * z),
          (300 + d) * sin(a + 0.012 * z),
          hot ? gold : ice,
          0.35 + rand(i * 8) * 1.7
        )
      }
    })
    c.save()
    c.translate(x, y)
    c.save()
    add()
    c.rotate(0.08 * t)
    c.globalAlpha = 0.8
    c.drawImage(suntex, -r * 2.083, -r * 2.083, r * 4.166, r * 4.166)
    c.restore()
    circle(0, 0, r, linear(-r, 0, r, r, '#080913', '#010207', '#040510'))
    c.save()
    add()
    ellipse(0, 0, r, r, '#ffffffad', max(0.7, r * 0.0026))
    for (let i = 0; i < 16; i++) {
      c.lineCap = 'round'
      ellipse(
        0,
        0,
        r + i * 0.22,
        r + i * 0.22,
        hot ? '#ffd79618' : '#acfaff1a',
        i * 0.64 + 0.8,
        0,
        a - 0.06 - i * 0.042,
        a + 0.06 + i * 0.042
      )
    }
    c.restore()
    flare(cos(a) * r, sin(a) * r, light, hot)
    c.restore()
  }
  function disk(u) {
    let rush = S(6.6, 8) ** 3
    let R = 144 + 84 * exp(-u * 1.2) + rush * 625
    cosmos(true, 1 + u * 0.035 + rush * 0.6, -0.26 + 0.095 * u)
    c.save()
    c.translate(80 * cos(u * 0.96), 30 * sin(u * 1.8))
    c.rotate(-0.36 + 0.19 * u + 0.43 * rush)
    let k = R / 150
    c.scale(k, k)
    add()
    glow(0, 0, 1100, 335, sun, 0.52)
    glow(0, 0, 840, 95, gold, 0.5)
    normal()
    corona(0, 0, 150, true, 3.37, 0.72)
    // Project the near plane and lens the far side around the event horizon.
    const bands = tex('bands', 960, 432, (w, h) => {
      let img = c.createImageData(w, h),
        p = img.data
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          let x = (i / w - 0.5) * 1800,
            y = (j / h - 0.5) * 825,
            b = max(0, 1 - (abs(x) / 223) ** 1.82)
          let lens = 152 * b ** 0.58
          let z = y < 0 ? (-y - lens) / (0.165 + b * 0.14) : y / 0.145
          let r = sqrt(x * x + z * z)
          let inside = r > 165 && r < 880 && (y > 0 || z > 0)
          if (!inside) continue
          let f = (r - 165) / 715
          let arm = sin(0.014 * x + r * 0.037) * 1.7 + 2 * sin(z * 0.03)
          let v = fb((r + arm) * 0.086, 33 + z * 0.005, 4)
          let power =
            (0.2 + 1.8 * v * v + 0.2 * sin(r * 0.52 + arm) * v) *
            pow(1 - f, 2.35) *
            (1.5 - (0.68 * x) / r)
          let q = 4 * (i + j * w)
          p[q] = 360 * power
          p[q + 1] = 125 * power * (1.6 - f)
          p[q + 2] = 62 * power * (1.3 - f)
          p[q + 3] = 255
        }
      c.putImageData(img, 0, 0)
    })
    add()
    c.drawImage(bands, -900, -412.5, 1800, 825)
    for (let j = 0; j < 560; j++) {
      let r = 171 + rand(j * 7 + 4) ** 2 * 555,
        a = rand(j * 33) * T + u * 3.7 * (170 / r) ** 1.45
      const x = r * cos(a),
        y = sin(a) * r
      const lens = y < 0 ? 152 * max(0, 1 - (abs(x) / 223) ** 1.82) ** 0.58 : 0
      let q = y < 0 ? y * (0.165 + lens * 0.00092) - lens : y * 0.145
      c.globalAlpha = (0.25 + rand(j * 5) * 0.66) * (1 - r / 800)
      line(
        x,
        q,
        x - y * 0.038,
        q +
          (x * 0.145 + (y < 0 ? x * abs(y) * 0.003 * min(1, lens / 48) : 0)) *
            0.038,
        j % 4 ? gold : white,
        0.6 + rand(j * 11)
      )
    }
    c.globalAlpha = 1
    glow(-198, 0, 260, 40, gold, 0.95)
    glow(-160, 0, 270, 6, white)
    ellipse(0, 0, 151, 151, '#fff6c9bc', 1.7)
    c.restore()
  }
  function streaks(speed, size, col) {
    c.save()
    add()
    for (let i = 1; i < 850; i++) {
      let a = rand(2 * i) * T,
        z = (rand(2 * i + 1) + speed) % 1,
        r = 24 + z ** 3 * 1000
      let l = (0.4 + z * z * size) * (0.2 + 0.8 * rand(i * 31))
      c.globalAlpha = 0.1 + 0.86 * z
      line(
        cos(a) * r,
        sin(a) * r,
        cos(a) * (r + l),
        sin(a) * (r + l),
        i % 6 ? col : white,
        0.3 + z * z * 2 * rand(i * 14)
      )
    }
    c.restore()
  }
  function tunnel(u) {
    cosmos(false, 1.4, -u * 0.32)
    c.save()
    c.rotate(0.6 * u + 0.35 * sin(u * 2))
    let f = u * 0.95 + u * u * 0.08
    let vx = 166 * sin(2 * u) * sin((PI * u) / 4),
      vy = 112 * sin(3 * u) * sin((PI * u) / 4)
    c.translate(vx, vy)
    add()
    for (let j = 0; j < 46; j++) {
      let z = (j / 46 + f * 0.48) % 1,
        d = 32 / (1.025 - z),
        a = z * 2.8 + u * 0.76
      let x = (-vx * d) / 700 + sin(5 * z + u) * d * 0.3,
        y = (-vy * d) / 800 + cos(5 * z + u) * d * 0.25
      let color = j % 5 === 0 ? gold : j % 3 ? cold : ice
      c.globalAlpha = 0.12 + 0.65 * z * z
      ellipse(x, y, d, d, color, d * 0.003, a, 0.15, 4.8)
      for (let k = 0; k < 6; k++) {
        let b = a + (k * T) / 6
        ellipse(x, y, d * 1.06, d * 1.06, color, d * 0.026, b, 0.1, 0.6)
        ellipse(x, y, d * 0.98, d * 0.98, white, d * 0.008, b, 0.5, 0.64)
        if (d > 200) {
          for (let m = 0; m < 13; m++)
            ellipse(
              x,
              y,
              d * 1.04,
              d * 1.04,
              color,
              d * 0.036,
              b,
              0.63 + 0.021 * m,
              0.64 + 0.021 * m
            )
        }
      }
    }
    c.globalAlpha = 1
    streaks(f, 150 + 90 * sin(u * PI * 2) ** 4, ice)
    for (let j = 0; j < 57; j++) {
      let a = rand(j * 32) * T,
        b = a + u * 0.3
      c.beginPath()
      c.moveTo(cos(a) * 25, sin(a) * 25)
      c.bezierCurveTo(
        cos(a) * 170,
        sin(a) * 170,
        cos(b) * 400,
        sin(b) * 400,
        cos(b + 0.3) * 1200,
        sin(b + 0.3) * 1200
      )
      c.strokeStyle = j % 6 ? '#399fff6a' : '#ff944b98'
      c.lineWidth = 0.4 + 3 * rand(j * 5)
      c.stroke()
    }
    glow(0, 0, 670, 670, cold, 0.5)
    flare(
      0,
      0,
      0.55 + 0.35 * sin(PI * u * 2) ** 8 + 7 * S(11.3, 12) ** 4,
      false
    )
    c.restore()
  }
  function gate(u) {
    c.save()
    c.translate(0, -47 + 9 * sin(t * 2.9))
    let rise = S(15.4, 16.55),
      open = S(17.1, 19.97),
      a = rise * (0.55 + u * 0.21)
    if (a === 0) {
      c.restore()
      return
    }
    c.scale(a, a)
    add()
    glow(0, 0, 380, 480, cold, 0.64)
    for (let j = 0; j < 4; j++) {
      let R = 235 + 19 * j + 12 * open * j
      let k = sin(u * 1.67 + j * 0.67) * open
      c.save()
      c.rotate(0.9 * k + j * 0.85 * open)
      c.scale(1, 1 - 0.75 * abs(k))
      ellipse(0, 0, R, R, '#a5ffffa6', 1)
      for (let m = 0; m < 9; m++) {
        let th = (m * T) / 9 + u * (j % 2 ? 1 : -1) * 0.8
        ellipse(
          0,
          0,
          R + 5,
          R + 5,
          j === 0 ? white : ice,
          j === 1 ? 4 : 1.3,
          th,
          0.02,
          0.42
        )
        circle(R * cos(th), R * sin(th), 2.5, white)
        glow(R * cos(th), R * sin(th), 26, 26, ice, 0.88)
      }
      c.restore()
    }
    normal()
    const poly = (p, col, stroke) => {
      c.beginPath()
      for (let [x, y] of p) c.lineTo(x, y)
      c.closePath()
      c.fillStyle = col
      c.fill()
      c.lineWidth = 1.14
      c.strokeStyle = stroke
      c.stroke()
    }
    let faces = []
    for (let i = 0; i < 6; i++) {
      let a = (i * PI) / 3 + u * 1.14 + open * 1.4,
        x1 = cos(a),
        x2 = cos(a + PI / 3),
        z1 = sin(a),
        z2 = sin(a + PI / 3)
      for (let side of [1, -1]) {
        let d = open ** 2,
          dx = d * (x1 + x2) * 80,
          dy = side * d * 74
        let p = [dx, side * 226 + dy],
          q = [dx + 108 * x1, dy + 21 * z1],
          r = [dx + 108 * x2, dy + 21 * z2]
        let l = 0.5 + 0.5 * cos(a + side * 0.62)
        faces.push({ z: z1 + z2, p, q, r, l, side })
      }
    }
    faces.sort((a, b) => a.z - b.z)
    for (let { p, q, r, l, side } of faces) {
      let light = l ** 5
      let g = linear(
        p[0],
        p[1],
        q[0] * 0.68 + r[0] * 0.32,
        q[1],
        light > 0.32 ? '#8bf7ff' : '#1466a1',
        '#030c23',
        light > 0.75 ? '#14688d' : '#071935',
        light > 0.22 ? '#66cfe9' : '#0d395d'
      )
      poly([p, q, r], g, '#8deaffb3')
      let m = [q[0] * 0.7 + r[0] * 0.3, side * 39 + q[1]]
      poly([p, m, r], light > 0.7 ? '#88fcff40' : '#00041952', '#c7fbff40')
      for (let n = 1; n < 8; n++) {
        let k = n * 0.125
        line(
          p[0],
          p[1],
          q[0] * k + r[0] * (1 - k),
          q[1] * k + r[1] * (1 - k),
          '#81edff30',
          0.64
        )
      }
    }
    add()
    glow(0, 0, 12 + open * 30, 850, ice, 0.76)
    flare(0, 0, 0.32 + open * 1.7 + S(19.54, 20) * 4, false)
    for (let i = 0; i < 210; i++) {
      let phi = rand(i + 123) * T + u * 0.36,
        h = (rand(i * 7) + u * 0.45) % 1,
        r = 96 + rand(i * 91) * 336 * (1 - h)
      let x = cos(phi) * r,
        y = (0.5 - h) * 630 + sin(phi) * r * 0.29
      c.globalAlpha = sin(PI * h)
      line(
        x,
        y,
        x - 1.7 * sin(phi),
        y + 7 * rand(i * 5),
        ice,
        0.42 + rand(i * 8) * 2.1
      )
    }
    c.restore()
  }
  function tidal(u) {
    let push = S(15.5, 20),
      tilt = 70 * (1 - S(12, 15)),
      pan = 44 * u + push * 180
    c.save()
    c.translate(0, tilt)
    cosmos(false, 1 + 0.035 * u, 0.2, 0.4 * pan - 100)
    let planet = tex('planet', 540, 540, (w, h) => {
      let pix = c.createImageData(w, h),
        p = pix.data
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let i = (y * w + x) * 4,
            X = (2 * x) / w - 1,
            Y = (2 * y) / h - 1,
            r = X * X + Y * Y
          if (r > 1) continue
          let z = sqrt(1 - r),
            haze = pow(r, 10),
            f = Y + 0.07 * z + 0.022 * fb(X * 9, Y * 11, 3)
          let b = fb(X * 2 + 12, f * 33, 5) + 0.06 * sin(f * 260),
            l = max(0, 0.46 * X + 0.86 * Y + 0.11 * z)
          let v = b * l ** 1.1 * 1.28,
            l2 = haze * (0.45 + l)
          p[i] = 4 + v * 94 + l2 * 63
          p[i + 1] = 13 + v * 172 + l2 * 122
          p[i + 2] = 28 + v * 211 + l2 * 175
          p[i + 3] = 255
        }
      c.putImageData(pix, 0, 0)
    })
    let px = -246 - u * 25,
      py = -157 - u * 17,
      r = 290 + u * 8
    c.save()
    c.translate(px, py)
    c.rotate(-0.26)
    add()
    glow(r * 0.42, r * 0.61, r * 1.32, r * 1.12, cold, 0.76)
    for (let j = 0; j < 86; j++) {
      let radius = r * (1.27 + rand(j + 109) * 0.72)
      ellipse(
        0,
        0,
        radius,
        radius * 0.14,
        '#8dd7ff3a',
        0.42 + rand(j) * 2,
        0,
        PI,
        T
      )
    }
    normal()
    c.drawImage(planet, -r, -r, 2 * r, 2 * r)
    add()
    for (let j = 0; j < 86; j++) {
      let radius = r * (1.27 + rand(j + 109) * 0.72)
      ellipse(
        0,
        0,
        radius,
        radius * 0.14,
        '#8dd7ff36',
        0.52 + rand(j) * 2,
        0,
        0,
        PI
      )
    }
    c.restore()
    c.save()
    add()
    glow(108, 117, 1630, 350, '#268dad', 0.95)
    glow(188, 114, 940, 239, '#ffa376', 0.86)
    glow(138, 110, 830, 90, white, 0.82)
    c.restore()
    let moonX = 429 - u * 31,
      moonY = -180 + u * 10
    circle(
      moonX,
      moonY,
      41,
      linear(
        moonX,
        moonY - 30,
        moonX - 16,
        moonY + 39,
        '#04091c',
        '#14253c',
        '#d4f6ff'
      )
    )
    ellipse(moonX, moonY, 41, 41, '#9ec6fd7a', 0.7)
    let horizon = 171
    for (let layer = 0; layer < 5; layer++) {
      let range = tex('ridge' + layer, 2460, 415, (w, h) => {
        let last = 0
        for (let x = 0; x < w; x++) {
          let d = abs(x - w / 2) / (w / 2),
            f = fb(x / 146, 21 * layer + 0.45, 8),
            z = fb(x / 36, layer + 9, 5)
          let m = (0.23 + d * 1.55) * (0.6 + layer * 0.12),
            a = (f ** 2 * 470 + z * 38) * m + 66 - layer * 16
          let col = ['#648298', '#3c5976', '#233955', '#10243c', '#060f20'][
            layer
          ]
          rect(x, h - a, 1, a + 2, col)
          if (a < last)
            rect(x, h - a, 1, (last - a) * 4 + rand(x) * 12, '#8ab0c14c')
          last = a
        }
      })
      let d = pan * (layer * 0.15 + 0.05)
      c.drawImage(range, -1230 - d, horizon - 415, 2460, 415)
    }
    flare(140 - u * 19, 94, 0.81 - 0.6 * push, true)
    gate(t - 16)
    // Mirror the skyline into displaced strips of water.
    let water = tex('water', 1600, 402, () => {}),
      wc = water.getContext('2d')
    wc.drawImage(
      ctx.canvas,
      0,
      ((450 + horizon + tilt - 402) * height) / 900,
      width,
      (402 * height) / 900,
      0,
      0,
      1600,
      402
    )
    c.save()
    c.translate(0, horizon)
    rect(-810, 0, 1620, 382, '#061026')
    c.globalAlpha = 0.72
    for (let y = 0; y < 313;) {
      let h = 1 + floor(y / 105),
        w = rand(y * 7 + 3)
      let delta =
        (sin(y * 3.1 + u * 3) + sin(y * 0.36 + u * 4) + w - 0.5) *
        (1 + y * 0.028)
      c.drawImage(
        water,
        0,
        401 - y - h,
        1600,
        h,
        -800 + delta,
        y,
        1600,
        h + 0.2
      )
      y += h
    }
    c.globalAlpha = 1
    rect(
      -810,
      0,
      1620,
      345,
      linear(0, 0, 0, 322, '#08253b11', '#03112769', '#040913f8')
    )
    add()
    for (let i = 0; i < 680; i++) {
      let v = rand(i * 3),
        y = 300 * v * v,
        x = (rand(i * 11) - 0.5) * 1670 + 16 * sin(u + i)
      let p = exp(-abs(x - 110 + u * 14) / (43 + v * 115))
      c.globalAlpha = (0.08 + 0.78 * p) * (0.56 + 0.44 * sin(i + u * 4))
      line(
        x,
        y,
        x + 3 + v * 59,
        y,
        p > 0.2 ? (push > 0.2 ? ice : gold) : ice,
        0.45 + v * 1.35
      )
    }
    c.restore()
    c.restore()
  }
  function nova(u) {
    let blast = 1 - exp(-u * 2.4),
      collapse = S(24.25, 25.96),
      pulse = exp(-6 * (u % 0.5))
    cosmos(true, 1 + 0.16 * blast, 0.55 + u * 0.09)
    c.save()
    add()
    let scale =
      (1.03 - 0.98 * collapse) * (0.13 + 0.87 * blast) * (1 + 0.064 * pulse)
    c.rotate(-0.8 + 0.16 * u + collapse * 1.8)
    c.scale(scale, scale * (0.76 + 0.23 * sin(u * 1.6)))
    glow(0, 0, 1190, 750, '#ff450f', 0.68)
    for (let j = 0; j < 3; j++) {
      let age = u - j * 0.5
      if (age < 0) continue
      let r = 585 * age ** 0.78
      for (let m = 0; m < 10; m++) {
        c.globalAlpha = (0.62 * (1 - S(0, 1.9, age))) / (1 + m * 0.66)
        ellipse(0, 0, r + m ** 1.6, r + m ** 1.6, white, m === 0 ? 3 : 1)
      }
    }
    // Each filament is an animated curve in 3D rotated around the hot core.
    for (let j = 0; j < 92; j++) {
      let th = rand(j * 13) * T + u * 0.36,
        seed = rand(j * 71),
        r = 165 + 285 * seed
      let freq = 4 + 2 * floor(rand(j * 72) * 2)
      c.beginPath()
      for (let i = 0; i <= 100; i++) {
        let a = (i / 100) * T,
          phase = a * freq + th + u * 1.64,
          b = a + 0.19 * sin(phase) + u * 0.1
        let d =
          r *
          (0.95 +
            0.18 * cos(3 * a - 1.6 * u + seed) +
            0.13 * sin(5 * a + u) +
            0.052 * sin(phase * 3.5))
        let z = sin(phase) * 136 + 110 * cos(4 * a + seed * 3 + u),
          k = 915 / (950 - z)
        let x = d * cos(b) * k,
          y = d * sin(b) * k + z * 0.53
        if (i === 0) c.moveTo(x, y)
        else c.lineTo(x, y)
      }
      c.strokeStyle = seed < 0.4 ? ice : j % 5 ? gold : sun
      c.globalAlpha = 0.18 + rand(j * 47) * 0.21
      c.lineWidth = 0.42 + rand(j * 94) * 1.44
      c.stroke()
    }
    for (let i = 0; i < 1480; i++) {
      let age = (rand(i * 59) + u * 0.35) % 1,
        a = rand(i * 34) * T + u * 0.45 + 0.65 * age,
        r = 700 * age ** 1.32
      r *= 0.9 + 0.17 * sin(a * 5 + u * 2)
      let x = cos(a) * r,
        y = sin(a) * r,
        z = rand(i * 21) ** 3
      let l = (0.01 + 0.1 * z) * (1 + 0.62 * collapse)
      c.globalAlpha = (0.26 + 0.74 * z) * sin(PI * age)
      line(
        x,
        y,
        x + (x - y * 0.5) * l,
        y + (y + x * 0.5) * l,
        i % 4 ? gold : ice,
        0.54 + z * 2.5
      )
    }
    c.globalAlpha = 1
    glow(0, 0, 560, 560, sun)
    glow(0, 0, 310, 310, gold)
    glow(0, 0, 174, 174, white)
    c.restore()
    flare(0, 0, (1.22 + pulse * 0.4) * (1 - 0.9 * collapse) + 4 * exp(-6 * u))
    c.save()
    add()
    streaks(0.22 * u, 32 + 180 * exp(-u * 2), gold)
    c.restore()
  }
  function title(u) {
    cosmos(false, 1.2 - 0.022 * u, -0.06 + u * 0.015)
    c.save()
    c.globalAlpha = 0.6
    rect(-850, -500, 1700, 1000, '#01030d')
    c.restore()
    let e = 1 - exp(-u * 2),
      r = 233 + 77 * exp(-u * 2) + u * 8
    corona(0, 0, r, true, -2.4 + u * 0.38, 0.53 + 2.5 * exp(-u * 4))
    c.save()
    rect(
      -850,
      -192,
      1700,
      384,
      linear(
        0,
        -192,
        0,
        192,
        '#02041200',
        '#03041166',
        '#02030aeb',
        '#03041166',
        '#02041200'
      )
    )
    c.strokeStyle = linear(
      0,
      -43,
      0,
      50,
      '#ffffff',
      '#c1d6e9',
      '#ffffff',
      '#ffe3be'
    )
    c.lineWidth = 7.8
    c.lineJoin = 'round'
    c.lineCap = 'square'
    let spacing = 111 + 32 * e + u * 4.8
    for (let j = 0; j < 7; j++) {
      let p = S(0.03, 0.97, u - 0.065 * abs(3 - j))
      if (p <= 0) continue
      c.save()
      c.translate((j - 3) * spacing, 0)
      c.globalAlpha = p
      c.scale(1, 0.18 + 0.82 * p)
      c.beginPath()
      const M = (x, y) => c.moveTo(x, y),
        L = (x, y) => c.lineTo(x, y)
      switch (j) {
        case 0:
        case 6:
          M(-36, -43)
          L(36, -43)
          M(-36, 0)
          L(22, 0)
          M(-36, 43)
          L(36, 43)
          break
        case 1:
          c.arc(3, 0, 45, 0.23 * PI, 1.77 * PI)
          break
        case 2:
          M(-29, -43)
          L(-29, 43)
          L(35, 43)
          break
        case 3:
          M(0, -43)
          L(0, 43)
          break
        case 4:
          M(-31, 43)
          L(-31, -43)
          L(11, -43)
          c.bezierCurveTo(46, -43, 46, 5, 11, 5)
          L(-12, 5)
          break
        case 5:
          M(31, -43)
          L(-10, -43)
          c.bezierCurveTo(-43, -43, -43, 0, -10, 0)
          L(10, 0)
          c.bezierCurveTo(43, 0, 43, 43, 10, 43)
          L(-32, 43)
          break
      }
      c.stroke()
      c.restore()
    }
    c.restore()
    c.save()
    add()
    let p = S(0.85, 1.74, u)
    c.globalAlpha = p
    for (let side of [-1, 1])
      line(side * 17, 104, side * 112 * p, 104, '#ffd9a5', 1.5)
    c.translate(0, 104)
    c.rotate(0.25 * PI)
    rect(-4, -4, 8, 8, white)
    glow(0, 0, 32, 32, gold, 0.7)
    c.restore()
  }
  c.save()
  c.scale(width / 1600, height / 900)
  c.translate(800, 450)
  rect(-800, -450, 1600, 900, '#02030b')
  if (t < 4) {
    const f = S(0, 4),
      r = 256 + 850 * (1 - f) ** 2
    cosmos(false, 1.17 - 0.13 * f, 0.15 - 0.2 * f)
    corona(
      -0.53 * (r - 270),
      0.97 * (r - 270),
      r,
      false,
      -1.53 + 0.29 * t,
      1.35 + 0.34 * cos(t * PI)
    )
    c.save()
    add()
    glow(-570, -255, 1020, 550, '#073e72', 0.46)
    c.restore()
  } else if (t < 8) {
    disk(t - 4)
    if (t >= 6.5) {
      c.save()
      c.globalAlpha = S(6.5, 7.6)
      streaks(0.53 * (t - 6.5), 120 * S(6.5, 8), white)
      c.restore()
    }
  } else if (t < 12) tunnel(t - 8)
  else if (t < 20) tidal(t - 12)
  else if (t < 26) nova(t - 20)
  else title(t - 26)
  // Stagger texture creation during the quiet establishing shot.
  if (t < 3.9) {
    c.save()
    c.beginPath()
    c.rect(-100, -100, 0, 0)
    c.clip()
    if (t > 0.46 && !cache.dust) cosmos(true, 1, 0)
    else if (t > 1.36 && !cache.bands) disk(0)
    c.restore()
  }
  c.save()
  add()
  for (let x of [4, 8, 12, 20, 26]) {
    let d = t - x,
      p = exp(-abs(d) * (d < 0 ? 16 : 7))
    if (p > 0.003) {
      c.globalAlpha = p * (x === 4 ? 0.64 : 0.92)
      rect(-800, -450, 1600, 900, x === 4 || x >= 20 ? '#fff1d7' : '#d1ecff')
    }
  }
  c.restore()
  let v = c.createRadialGradient(0, 0, 285, 0, 0, 930)
  v.addColorStop(0, '#02030c00')
  v.addColorStop(0.6, '#00031330')
  v.addColorStop(1, '#00000abc')
  rect(-800, -450, 1600, 900, v)
  let fade = max(0.68 * (1 - S(0, 0.64)), S(29.14, 29.96))
  if (fade > 0) {
    c.globalAlpha = fade
    rect(-800, -450, 1600, 900, '#000000')
  }
  c.restore()
}
function composeAudio(note, duration) {
  // 120 BPM, 15 bars. D minor, suspended ninths, final open fifth.
  const hz = (m) => 440 * 2 ** ((m - 69) / 12)
  const play = (voice, t, len, m, amp, pan = 0) =>
    note(voice, t, len, hz(m), amp, pan)
  function echo(t, m, vel, len = 1.35) {
    play('bell', t, len, m, vel, -0.12)
    play('pluck', t, 0.46, m - 12, vel * 0.56, 0.24)
    for (let i = 1; i < 4; i++)
      play('bell', t + 0.375 * i, len, m, vel * 0.43 ** i, i % 2 ? 0.79 : -0.71)
  }
  const D = [38, 50, 57, 62, 65, 76],
    Bb = [34, 53, 58, 62, 69, 72],
    F = [41, 48, 57, 60, 65, 72],
    C = [36, 48, 55, 62, 64, 67],
    G = [31, 50, 58, 62, 65, 69],
    A = [33, 52, 57, 61, 64, 70]
  let score = [
    D,
    Bb,
    D,
    C,
    Bb,
    A,
    F,
    C,
    G,
    A,
    D,
    Bb,
    C,
    [38, 50, 57, 62, 69, 76],
    [38, 50, 57, 62, 69, 74],
  ]
  for (let bar = 0; bar < 15; bar++) {
    const chord = score[bar],
      t = 2 * bar
    const drive = (bar >= 2 && bar <= 5) || (bar >= 8 && bar <= 12)
    const full =
      bar === 4 || bar === 5 || bar === 10 || bar === 11 || bar === 12
    const roll = bar === 5 || bar === 9
    play('pad', t, bar === 14 ? 1.95 : 2.42, chord[0], 0.36)
    for (let j = 1; j < 6; j++) {
      let gain = (full ? 0.195 : 0.148) * (1 - 0.078 * j)
      play(
        'pad',
        t + 0.031 * j,
        bar === 14 ? 1.77 : 2.54,
        chord[j],
        gain,
        (j % 2 ? -1 : 1) * 0.72
      )
    }
    if (drive) {
      for (let i = 0; i < 8; i++) {
        let a = t + i * 0.25,
          off = i % 2
        if (
          a < 25.5 &&
          (i === 0 || i === 4 || (full && i % 2 === 0) || i === 7)
        ) {
          note('kick', a, 0.47, 64, i === 7 ? 0.28 : 0.53, 0, 36)
          note('noise', a, 0.064, 4100, 0.064, 0, 530)
        }
        if (a < 25.5) {
          play(
            'bass',
            a + 0.034,
            0.245,
            chord[0] + (i === 3 || i === 6 ? 12 : 0),
            off ? 0.198 : 0.27
          )
          note(
            'noise',
            a + 0.008,
            off ? 0.108 : 0.045,
            off ? 10200 : 6000,
            off ? 0.075 : 0.032,
            off ? -0.41 : 0.43,
            4700
          )
        }
        if ((i === 2 || i === 6) && a < 25.5) {
          note('noise', a, 0.29, 4150, 0.175, 0.08, 820)
          note('sine', a, 0.125, 214, 0.12, 0, 83)
          note('noise', a + 0.021, 0.143, 6700, 0.084, -0.54, 1300)
        }
        let pitch = chord[[1, 3, 4, 2, 5, 3, 2, 4][i]]
        if (a < 25.5) {
          play(
            'pluck',
            a,
            0.54,
            pitch + 12,
            off ? 0.084 : 0.128,
            Math.sin(i * 2.4) * 0.62
          )
          if (full)
            play(
              'pluck',
              a + 0.125,
              0.34,
              chord[[2, 4, 2, 3][i % 4]] + 12,
              0.067,
              -0.54 * Math.cos(i * 2)
            )
        }
      }
    }
    if (roll)
      for (let i = 0; i < 12; i++) {
        let a = t + 1 + (i < 4 ? i / 8 : 0.5 + (i - 4) / 16)
        note(
          'noise',
          a,
          0.115,
          2100 + i * 410,
          0.044 + 0.009 * i,
          Math.cos(i) * 0.46
        )
        note('sine', a, 0.076, 146 + 8 * i, 0.068, 0, 95)
      }
  }
  for (let [t, m, v] of [
    [0.08, 74, 0.24],
    [1.5, 81, 0.119],
    [2, 77, 0.178],
    [2.75, 76, 0.108],
    [3.5, 72, 0.13],
    [4, 74, 0.21],
    [5.5, 69, 0.15],
    [6, 76, 0.19],
    [7, 79, 0.156],
    [8, 81, 0.19],
    [9, 77, 0.15],
    [9.75, 74, 0.15],
    [10, 76, 0.19],
    [11.25, 73, 0.13],
    [12.1, 77, 0.213],
    [13, 81, 0.15],
    [13.75, 84, 0.14],
    [14.5, 79, 0.176],
    [15.75, 76, 0.11],
    [16, 74, 0.2],
    [16.75, 70, 0.13],
    [17.5, 77, 0.14],
    [18, 76, 0.19],
    [19, 81, 0.164],
    [20, 86, 0.197],
    [20.75, 81, 0.171],
    [21.5, 77, 0.13],
    [22, 82, 0.2],
    [22.75, 81, 0.18],
    [23.5, 77, 0.177],
    [24, 79, 0.2],
    [24.5, 76, 0.18],
    [25, 72, 0.13],
    [26, 74, 0.205],
    [27.5, 81, 0.104],
    [28, 86, 0.095],
  ])
    echo(t, m, v, t < 26 ? 1.4 : 1.7)
  for (let t of [0, 4, 8, 12, 16, 20, 26]) {
    let amp = t === 12 || t === 16 ? 0.61 : 1
    note('bass', t, 1.15, 84, 0.393 * amp, 0, 26)
    note('sine', t, 1.22, 54, 0.26 * amp, 0, 33)
    note('noise', t, 1.3, 1900, 0.129 * amp, -0.17, 140)
    note('sweep', t, 1.66, 4200, 0.064 * amp, 0.62, 170)
    if (t > 0) {
      note('sweep', t - 1.31, 1.59, 95, 0.149 * amp, -0.51, 5340)
      note('sweep', t - 0.81, 1.18, 320, 0.12 * amp, 0.57, 7370)
    }
  }
  note('sweep', 6.8, 2.3, 188, 0.104, -0.52, 4100)
  note('sweep', 9.6, 2.55, 470, 0.1, 0.62, 5210)
  note('sweep', 18.1, 2.08, 55, 0.18, -0.34, 6500)
  note('sweep', 24.4, 1.61, 360, 0.127, 0.42, 7800)
  note('sine', 25.25, 0.68, 175, 0.095, 0, 30)
}`
