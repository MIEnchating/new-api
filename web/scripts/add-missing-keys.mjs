import fs from 'node:fs/promises'
import path from 'node:path'

const LOCALES_DIR = path.resolve('src/i18n/locales')

function stableStringify(obj) {
  return JSON.stringify(obj, null, 2) + '\n'
}

const newKeys = {
  en: {
    'Enter both the AccessKey ID and AccessKey Secret.':
      'Enter both the AccessKey ID and AccessKey Secret.',
    'Enter AccessKey ID': 'Enter AccessKey ID',
    'Enter AccessKey Secret': 'Enter AccessKey Secret',
    'AccessKey ID': 'AccessKey ID',
    'AccessKey Secret': 'AccessKey Secret',
    'Leave both fields blank to keep the current AccessKey pair.':
      'Leave both fields blank to keep the current AccessKey pair.',
    'The credential is encrypted in the local data directory; keep data/aliyun-captcha.key in backups.':
      'The credential is encrypted in the local data directory; keep data/aliyun-captcha.key in backups.',
  },
  zh: {
    'Enter both the AccessKey ID and AccessKey Secret.':
      '请同时填写 AccessKey ID 和 AccessKey Secret。',
    'Enter AccessKey ID': '输入 AccessKey ID',
    'Enter AccessKey Secret': '输入 AccessKey Secret',
    'AccessKey ID': '访问密钥 ID',
    'AccessKey Secret': '访问密钥 Secret',
    'Leave both fields blank to keep the current AccessKey pair.':
      '两项均留空可保留当前访问密钥。',
    'The credential is encrypted in the local data directory; keep data/aliyun-captcha.key in backups.':
      '凭据会加密保存在本地数据目录，备份时请保留 data/aliyun-captcha.key。',
  },
  'zh-TW': {
    'Enter both the AccessKey ID and AccessKey Secret.':
      '請同時填寫 AccessKey ID 和 AccessKey Secret。',
    'Enter AccessKey ID': '輸入 AccessKey ID',
    'Enter AccessKey Secret': '輸入 AccessKey Secret',
    'AccessKey ID': '存取金鑰 ID',
    'AccessKey Secret': '存取金鑰 Secret',
    'Leave both fields blank to keep the current AccessKey pair.':
      '兩項皆留空可保留目前存取金鑰。',
    'The credential is encrypted in the local data directory; keep data/aliyun-captcha.key in backups.':
      '憑證會加密儲存在本機資料目錄，備份時請保留 data/aliyun-captcha.key。',
  },
  fr: {
    'Enter both the AccessKey ID and AccessKey Secret.':
      'Saisissez l’AccessKey ID et l’AccessKey Secret.',
    'Enter AccessKey ID': 'Saisissez l’AccessKey ID',
    'Enter AccessKey Secret': 'Saisissez l’AccessKey Secret',
    'AccessKey ID': 'AccessKey ID',
    'AccessKey Secret': 'AccessKey Secret',
    'Leave both fields blank to keep the current AccessKey pair.':
      'Laissez les deux champs vides pour conserver les clés actuelles.',
    'The credential is encrypted in the local data directory; keep data/aliyun-captcha.key in backups.':
      'Les identifiants sont chiffrés dans le répertoire de données local ; incluez data/aliyun-captcha.key dans vos sauvegardes.',
  },
  ja: {
    'Enter both the AccessKey ID and AccessKey Secret.':
      'AccessKey ID と AccessKey Secret の両方を入力してください。',
    'Enter AccessKey ID': 'AccessKey ID を入力',
    'Enter AccessKey Secret': 'AccessKey Secret を入力',
    'AccessKey ID': 'AccessKey ID',
    'AccessKey Secret': 'AccessKey Secret',
    'Leave both fields blank to keep the current AccessKey pair.':
      '両方を空欄にすると現在のキーを維持します。',
    'The credential is encrypted in the local data directory; keep data/aliyun-captcha.key in backups.':
      '認証情報はローカルのデータディレクトリで暗号化されます。バックアップには data/aliyun-captcha.key を含めてください。',
  },
  ru: {
    'Enter both the AccessKey ID and AccessKey Secret.':
      'Введите AccessKey ID и AccessKey Secret.',
    'Enter AccessKey ID': 'Введите AccessKey ID',
    'Enter AccessKey Secret': 'Введите AccessKey Secret',
    'AccessKey ID': 'AccessKey ID',
    'AccessKey Secret': 'AccessKey Secret',
    'Leave both fields blank to keep the current AccessKey pair.':
      'Оставьте оба поля пустыми, чтобы сохранить текущую пару ключей.',
    'The credential is encrypted in the local data directory; keep data/aliyun-captcha.key in backups.':
      'Учётные данные шифруются в локальном каталоге данных. Включайте data/aliyun-captcha.key в резервные копии.',
  },
  vi: {
    'Enter both the AccessKey ID and AccessKey Secret.':
      'Nhập cả AccessKey ID và AccessKey Secret.',
    'Enter AccessKey ID': 'Nhập AccessKey ID',
    'Enter AccessKey Secret': 'Nhập AccessKey Secret',
    'AccessKey ID': 'AccessKey ID',
    'AccessKey Secret': 'AccessKey Secret',
    'Leave both fields blank to keep the current AccessKey pair.':
      'Để trống cả hai trường để giữ cặp khóa hiện tại.',
    'The credential is encrypted in the local data directory; keep data/aliyun-captcha.key in backups.':
      'Thông tin xác thực được mã hóa trong thư mục dữ liệu cục bộ. Hãy sao lưu cả data/aliyun-captcha.key.',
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
