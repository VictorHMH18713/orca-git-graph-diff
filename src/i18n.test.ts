import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import {
  FALLBACK_LOCALE,
  getLocale,
  MESSAGES,
  parseLanguageSetting,
  pickLocale,
  resolveLocale,
  setLocale,
  SUPPORTED_LOCALES,
  t,
  tn,
  type MessageKey
} from './i18n'

function placeholders(text: string): string[] {
  return Array.from(text.matchAll(/\{(\w+)\}/g), (m) => m[1]).sort()
}

test('resolveLocale maps Orca locale tags to a bundled language', () => {
  assert.equal(resolveLocale('zh'), 'zh-CN')
  assert.equal(resolveLocale('zh-CN'), 'zh-CN')
  assert.equal(resolveLocale('zh_CN'), 'zh-CN')
  assert.equal(resolveLocale('zh-Hans'), 'zh-CN')
  assert.equal(resolveLocale('zh-Hant'), 'zh-CN')
  assert.equal(resolveLocale('ZH-cn'), 'zh-CN')
  assert.equal(resolveLocale('en'), 'en')
  assert.equal(resolveLocale('en-GB'), 'en')
  assert.equal(resolveLocale('de'), 'en')
  assert.equal(resolveLocale('ja-JP'), 'en')
  assert.equal(resolveLocale(''), 'en')
  assert.equal(resolveLocale(undefined), 'en')
  assert.equal(resolveLocale(null), 'en')
})

test('the language setting overrides Orca, and unknown values mean auto', () => {
  assert.equal(parseLanguageSetting('en'), 'en')
  assert.equal(parseLanguageSetting('zh-CN'), 'zh-CN')
  assert.equal(parseLanguageSetting('auto'), 'auto')
  assert.equal(parseLanguageSetting('fr'), 'auto')
  assert.equal(parseLanguageSetting(undefined), 'auto')
  assert.equal(parseLanguageSetting(42), 'auto')

  assert.equal(pickLocale('auto', 'zh'), 'zh-CN')
  assert.equal(pickLocale('auto', 'fr'), 'en')
  assert.equal(pickLocale('en', 'zh'), 'en')
  assert.equal(pickLocale('zh-CN', 'en'), 'zh-CN')
})

test('every language has the same keys, non-empty text and matching placeholders', () => {
  const reference = MESSAGES[FALLBACK_LOCALE]
  const keys = Object.keys(reference).sort() as MessageKey[]
  for (const locale of SUPPORTED_LOCALES) {
    const table = MESSAGES[locale]
    assert.deepEqual(Object.keys(table).sort(), keys, `${locale} keys`)
    for (const key of keys) {
      assert.ok(table[key].trim().length > 0, `${locale} ${key} is empty`)
      assert.deepEqual(placeholders(table[key]), placeholders(reference[key]), `${locale} ${key}`)
    }
  }
})

test('English text contains no Chinese characters', () => {
  for (const [key, text] of Object.entries(MESSAGES.en)) {
    assert.ok(!/[一-鿿]/.test(text), `en ${key}`)
  }
})

test('plural keys come in one/other pairs', () => {
  const keys = Object.keys(MESSAGES[FALLBACK_LOCALE])
  for (const key of keys) {
    if (key.endsWith('.one')) assert.ok(keys.includes(`${key.slice(0, -4)}.other`), key)
    if (key.endsWith('.other')) assert.ok(keys.includes(`${key.slice(0, -6)}.one`), key)
  }
})

test('t and tn follow the active language and fill placeholders', () => {
  try {
    setLocale('en')
    assert.equal(getLocale(), 'en')
    assert.equal(t('action.add'), 'Add')
    assert.equal(t('repo.groupLocal', { count: 3 }), 'Local repositories (3)')
    assert.equal(t('repo.sshServer', { host: 'box' }), 'SSH server: box')
    assert.equal(tn('files.count', 1), '1 file')
    assert.equal(tn('files.count', 0), '0 files')
    assert.equal(
      tn('compare.filesChanged', 2, { additions: 5, deletions: 1 }),
      '2 changed files (+5 / -1)'
    )
    // A missing parameter is left visible rather than rendered as "undefined".
    assert.equal(t('repo.sshServer'), 'SSH server: {host}')
    // A value is inserted as-is, even when it looks like a placeholder.
    assert.equal(t('repo.added', { name: '{host}' }), 'Added repository: {host}')

    assert.equal(setLocale('zh-CN'), true)
    assert.equal(setLocale('zh-CN'), false)
    assert.equal(t('action.add'), '添加')
    assert.equal(t('repo.groupLocal', { count: 3 }), '本机仓库 (3)')
    assert.equal(tn('files.count', 1), '1 个文件')
  } finally {
    setLocale(FALLBACK_LOCALE)
  }
})

test('every translation key in panel.html exists', () => {
  // `orca plugin test` runs from the plugin folder.
  const html = readFileSync('src/panel.html', 'utf8')
  const used = Array.from(html.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g), (m) => m[1])
  assert.ok(used.length > 0)
  const known = new Set(Object.keys(MESSAGES[FALLBACK_LOCALE]))
  for (const key of used) assert.ok(known.has(key), `unknown key in panel.html: ${key}`)
  assert.ok(!/[一-鿿]/.test(html), 'panel.html should hold no hardcoded Chinese text')
})
