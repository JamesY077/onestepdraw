/**
 * 对话附件的文字提取。
 *
 * Agent 需要真的「读」文件，而不是只拿到文件名：
 * - 纯文本 / Markdown / 代码 / CSV 直接读；
 * - PDF 用 pdf.js 逐页取文字；
 * - docx / pptx / xlsx / odt / epub 解压后从 XML 里取文字；
 * - 扫描版 PDF、旧版 .doc / .ppt / .xls 这种没有文字层的二进制格式，
 *   返回空字符串，由调用方提示用户转换格式。
 */
import { unzipSync } from 'fflate'

/** 单个文件最多交给模型这么多字符，约 3–6 万 token，避免一轮把上下文打满。 */
export const MAX_DOCUMENT_CHARS = 60_000

const PLAIN_TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'jsonl', 'csv', 'tsv', 'srt', 'vtt',
  'html', 'htm', 'css', 'scss', 'less', 'js', 'mjs', 'cjs', 'ts', 'tsx',
  'jsx', 'vue', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'sh', 'zsh',
  'yaml', 'yml', 'toml', 'ini', 'xml', 'svg', 'sql', 'log', 'tex', 'r',
])

const ZIP_DOCUMENT_EXTENSIONS = new Set(['docx', 'pptx', 'xlsx', 'odt', 'odp', 'ods', 'epub'])

export function extensionOf(name: string): string {
  const index = name.lastIndexOf('.')
  return index >= 0 ? name.slice(index + 1).toLowerCase() : ''
}

export function canExtractDocument(file: File): boolean {
  const ext = extensionOf(file.name)
  const mime = (file.type || '').toLowerCase()
  return (
    PLAIN_TEXT_EXTENSIONS.has(ext) ||
    ZIP_DOCUMENT_EXTENSIONS.has(ext) ||
    ext === 'pdf' ||
    ext === 'rtf' ||
    mime.startsWith('text/') ||
    mime.includes('json') ||
    mime.includes('xml') ||
    mime === 'application/pdf'
  )
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, '&')
}

/** 把 Word / PPT / ODF 的 XML 拍平成可读文本，保留段落与制表符。 */
function xmlToText(xml: string): string {
  return decodeEntities(
    xml
      .replace(/<w:tab[^>]*\/>/g, '\t')
      .replace(/<w:br[^>]*\/>/g, '\n')
      .replace(/<text:line-break[^>]*\/>/g, '\n')
      .replace(/<text:tab[^>]*\/>/g, '\t')
      .replace(/<a:br[^>]*\/>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<\/w:tr>/g, '\n')
      .replace(/<\/a:p>/g, '\n')
      .replace(/<\/text:p>/g, '\n')
      .replace(/<\/text:h>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    // Word / PPT 的 XML 常带缩进换行，去掉只由空白组成的行，避免正文被空行撑开。
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

/** 按自然顺序排列 slide1、slide2 … slide10，避免字典序把 10 排到 2 前面。 */
function sortByNumber(names: string[]): string[] {
  return [...names].sort((a, b) => {
    const na = Number((a.match(/(\d+)(?=\.xml$)/) || [])[1] || 0)
    const nb = Number((b.match(/(\d+)(?=\.xml$)/) || [])[1] || 0)
    return na - nb
  })
}

function readZipDocument(file: File, ext: string): Promise<string> {
  return file.arrayBuffer().then((buffer) => {
    const zip = unzipSync(new Uint8Array(buffer))
    const decoder = new TextDecoder('utf-8')
    const read = (name: string) => (zip[name] ? decoder.decode(zip[name]) : '')

    if (ext === 'docx') {
      const body = xmlToText(read('word/document.xml'))
      const footnotes = zip['word/footnotes.xml'] ? xmlToText(read('word/footnotes.xml')) : ''
      return [body, footnotes].filter(Boolean).join('\n\n')
    }

    if (ext === 'pptx') {
      const slides = sortByNumber(Object.keys(zip).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)))
      return slides
        .map((name, index) => `第 ${index + 1} 页：\n${xmlToText(decoder.decode(zip[name]))}`)
        .join('\n\n')
    }

    if (ext === 'xlsx') {
      const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) =>
        xmlToText(match[1]).replace(/\n/g, ' '),
      )
      const sheets = sortByNumber(Object.keys(zip).filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)))
      const blocks = sheets.map((name, sheetIndex) => {
        const rows = [...decoder.decode(zip[name]).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)]
        const lines = rows
          .map((row) => {
            const cells = [...row[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)].map((cell) => {
              const type = (cell[1].match(/\bt="([^"]+)"/) || [])[1] || ''
              if (type === 's') {
                const index = Number((cell[2].match(/<v>([\s\S]*?)<\/v>/) || [])[1] || -1)
                return shared[index] || ''
              }
              if (type === 'inlineStr') return xmlToText(cell[2])
              return xmlToText((cell[2].match(/<v>([\s\S]*?)<\/v>/) || [])[1] || '')
            })
            return cells.join('\t').trim()
          })
          .filter(Boolean)
        return lines.length ? `工作表 ${sheetIndex + 1}：\n${lines.join('\n')}` : ''
      })
      return blocks.filter(Boolean).join('\n\n')
    }

    if (ext === 'epub') {
      const chapters = Object.keys(zip)
        .filter((name) => /\.(xhtml|html|htm)$/i.test(name))
        .sort()
      return chapters
        .map((name, index) => `第 ${index + 1} 节：\n${xmlToText(decoder.decode(zip[name]))}`)
        .join('\n\n')
    }

    // odt / odp / ods
    return xmlToText(read('content.xml'))
  })
}

function readRtf(raw: string): string {
  // 中文 RTF 常见 \'xx（按代码页编码）与 \uN 两种写法，这里只做尽力还原。
  const decoded = raw.replace(/\\u(-?\d+)\??/g, (_, value) => {
    const code = Number(value)
    return String.fromCharCode(code < 0 ? code + 65536 : code)
  })
  return decoded
    .replace(/\\par[d]?\b/g, '\n')
    .replace(/\\tab\b/g, '\t')
    .replace(/\\'([0-9a-f]{2})/gi, (_, hex) => {
      try {
        return new TextDecoder('gbk').decode(new Uint8Array([Number.parseInt(hex, 16)]))
      } catch {
        return ''
      }
    })
    .replace(/\\[a-z]+-?\d*\s?/gi, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function readPdf(file: File): Promise<string> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  const doc = await task.promise
  const pages: string[] = []
  try {
    // 大 PDF 先读前 300 页；超出部分宁可提示，也不要卡住整个对话框。
    const total = Math.min(doc.numPages, 300)
    for (let index = 1; index <= total; index += 1) {
      const page = await doc.getPage(index)
      const content = await page.getTextContent()
      const text = content.items
        .map((item) => {
          if (!('str' in item)) return ''
          return `${item.str}${item.hasEOL ? '\n' : ''}`
        })
        .join('')
        .trim()
      if (text) pages.push(text)
      if (pages.join('\n').length > MAX_DOCUMENT_CHARS * 2) break
    }
  } finally {
    await task.destroy().catch(() => {})
  }
  // PDF 常把汉字拆成兼容区字形（如「⼆」），统一成常规汉字再交给模型。
  return pages.join('\n\n').normalize('NFKC')
}

function truncate(text: string): string {
  if (text.length <= MAX_DOCUMENT_CHARS) return text
  return `${text.slice(0, MAX_DOCUMENT_CHARS)}\n…（已截断，原文共 ${text.length.toLocaleString('zh-CN')} 字符；需要更多内容请分段上传或告诉我关注哪一部分）`
}

/** 提取附件里的文字；无法提取时返回空字符串。 */
export async function readDocumentText(file: File): Promise<string> {
  const ext = extensionOf(file.name)
  const mime = (file.type || '').toLowerCase()
  try {
    if (ext === 'pdf' || mime === 'application/pdf') {
      return truncate(await readPdf(file))
    }
    if (ZIP_DOCUMENT_EXTENSIONS.has(ext)) {
      return truncate(await readZipDocument(file, ext))
    }
    if (ext === 'rtf') {
      return truncate(readRtf(await file.text()))
    }
    if (
      PLAIN_TEXT_EXTENSIONS.has(ext) ||
      mime.startsWith('text/') ||
      mime.includes('json') ||
      mime.includes('xml')
    ) {
      const text = await file.text()
      return truncate(text.replace(/\r\n/g, '\n'))
    }
  } catch {
    return ''
  }
  return ''
}
