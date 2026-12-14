import fs from 'node:fs/promises'
import path from 'node:path'

const LOCALES_DIR = path.resolve('src/i18n/locales')

function stableStringify(obj) {
  return JSON.stringify(obj, null, 2) + '\n'
}

const newKeys = {
  en: {
    'Generate video': 'Generate video',
    'Rendering video…': 'Rendering video…',
    'Rendering video locally…': 'Rendering video locally…',
    'The original high-quality local render is kept at its generated resolution and frame rate. Gallery cards use a separate small silent preview. Maximum size: 250 MiB.':
      'The original high-quality local render is kept at its generated resolution and frame rate. Gallery cards use a separate small silent preview. Maximum size: 250 MiB.',
  },
  zh: {
    'Generate video': '生成视频',
    'Rendering video…': '正在渲染视频…',
    'Rendering video locally…': '正在本地渲染视频…',
    'The original high-quality local render is kept at its generated resolution and frame rate. Gallery cards use a separate small silent preview. Maximum size: 250 MiB.':
      '作品会保留本地渲染的原始分辨率和帧率，画廊卡片另用静音小预览。最大文件 250 MiB。',
  },
  'zh-TW': {
    'Generate video': '產生影片',
    'Rendering video…': '正在轉製影片…',
    'Rendering video locally…': '正在本機轉製影片…',
    'The original high-quality local render is kept at its generated resolution and frame rate. Gallery cards use a separate small silent preview. Maximum size: 250 MiB.':
      '作品會保留本機轉製的原始解析度和影格率，畫廊卡片另用靜音小預覽。最大檔案 250 MiB。',
  },
  fr: {
    'Generate video': 'Générer la vidéo',
    'Rendering video…': 'Rendu de la vidéo…',
    'Rendering video locally…': 'Rendu de la vidéo sur cet appareil…',
    'The original high-quality local render is kept at its generated resolution and frame rate. Gallery cards use a separate small silent preview. Maximum size: 250 MiB.':
      'La vidéo locale d’origine conserve sa résolution et sa fréquence d’images. Les cartes utilisent un aperçu muet distinct et léger. Taille maximale : 250 Mio.',
  },
  ja: {
    'Generate video': '動画を生成',
    'Rendering video…': '動画をレンダリング中…',
    'Rendering video locally…': 'この端末で動画をレンダリング中…',
    'The original high-quality local render is kept at its generated resolution and frame rate. Gallery cards use a separate small silent preview. Maximum size: 250 MiB.':
      'ローカルレンダリングした動画の解像度とフレームレートを維持します。ギャラリーのカードでは別の軽量な無音プレビューを使います。上限は250 MiBです。',
  },
  ru: {
    'Generate video': 'Создать видео',
    'Rendering video…': 'Рендеринг видео…',
    'Rendering video locally…': 'Рендеринг видео на этом устройстве…',
    'The original high-quality local render is kept at its generated resolution and frame rate. Gallery cards use a separate small silent preview. Maximum size: 250 MiB.':
      'Локальный ролик сохраняет исходное разрешение и частоту кадров. В карточках галереи используется отдельный лёгкий предпросмотр без звука. Максимум — 250 МиБ.',
  },
  vi: {
    'Generate video': 'Tạo video',
    'Rendering video…': 'Đang kết xuất video…',
    'Rendering video locally…': 'Đang kết xuất video trên thiết bị này…',
    'The original high-quality local render is kept at its generated resolution and frame rate. Gallery cards use a separate small silent preview. Maximum size: 250 MiB.':
      'Video kết xuất cục bộ giữ nguyên độ phân giải và tốc độ khung hình. Thẻ thư viện dùng bản xem trước nhỏ, tách biệt và tắt tiếng. Tối đa 250 MiB.',
  },
}

async function main() {
  let totalAdded = 0

  for (const [locale, trans] of Object.entries(newKeys)) {
    const filePath = path.join(LOCALES_DIR, `${locale}.json`)
    const json = JSON.parse(await fs.readFile(filePath, 'utf8'))

    let count = 0
    for (const [key, value] of Object.entries(trans)) {
      if (!Object.prototype.hasOwnProperty.call(json.translation, key)) {
        json.translation[key] = value
        count++
      } else if (json.translation[key] !== value) {
        json.translation[key] = value
        count++
      }
    }

    if (count > 0) {
      json.translation = Object.fromEntries(
        Object.entries(json.translation).sort(([a], [b]) => a.localeCompare(b))
      )
      await fs.writeFile(filePath, stableStringify(json), 'utf8')
    }

    console.log(`${locale}: ${count} translations applied`)
    totalAdded += count
  }

  console.log(`\nTotal: ${totalAdded} translations applied`)
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
