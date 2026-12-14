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
  },
  zh: {
    'Generate video': '生成视频',
    'Rendering video…': '正在渲染视频…',
    'Rendering video locally…': '正在本地渲染视频…',
  },
  'zh-TW': {
    'Generate video': '產生影片',
    'Rendering video…': '正在轉製影片…',
    'Rendering video locally…': '正在本機轉製影片…',
  },
  fr: {
    'Generate video': 'Générer la vidéo',
    'Rendering video…': 'Rendu de la vidéo…',
    'Rendering video locally…': 'Rendu de la vidéo sur cet appareil…',
  },
  ja: {
    'Generate video': '動画を生成',
    'Rendering video…': '動画をレンダリング中…',
    'Rendering video locally…': 'この端末で動画をレンダリング中…',
  },
  ru: {
    'Generate video': 'Создать видео',
    'Rendering video…': 'Рендеринг видео…',
    'Rendering video locally…': 'Рендеринг видео на этом устройстве…',
  },
  vi: {
    'Generate video': 'Tạo video',
    'Rendering video…': 'Đang kết xuất video…',
    'Rendering video locally…': 'Đang kết xuất video trên thiết bị này…',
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
