/**
 * 对话附件文字提取回归：不多花钱、不联网，覆盖 docx / xlsx / 文本 / RTF / 未知二进制。
 * PDF 走浏览器里的 pdfjs worker，这里不重复跑，避免在 Node 里伪造 worker。
 */
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { strToU8, zipSync } from 'fflate'

const vite = await createServer({ server: { middlewareMode: true, watch: null }, appType: 'custom', logLevel: 'error' })
const { readDocumentText, canExtractDocument, MAX_DOCUMENT_CHARS } = await vite.ssrLoadModule(
  '/src/features/agent/documentText.ts',
)

let passed = 0
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1
      console.log(`✓ ${name}`)
    })
    .catch((error) => {
      console.error(`✗ ${name}`)
      throw error
    })
}

await check('docx：按段落提取正文，不丢中文', async () => {
  const xml = `<?xml version="1.0"?><w:document><w:body>
    <w:p><w:r><w:t>步帧需求文档</w:t></w:r></w:p>
    <w:p><w:r><w:t>第一幕：清晨的城市刚刚醒来。</w:t></w:r></w:p>
    <w:p><w:r><w:t>第二幕：咖啡在杯子里打着转。</w:t></w:r></w:p>
  </w:body></w:document>`
  const file = new File([zipSync({ 'word/document.xml': strToU8(xml) })], '需求.docx')
  const text = await readDocumentText(file)
  assert.equal(text, '步帧需求文档\n第一幕：清晨的城市刚刚醒来。\n第二幕：咖啡在杯子里打着转。')
})

await check('xlsx：共享字符串 + 数字按行列还原', async () => {
  const shared = `<sst><si><t>镜头</t></si><si><t>时长</t></si><si><t>开场</t></si></sst>`
  const sheet = `<worksheet><sheetData>
    <row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row>
    <row><c t="s"><v>2</v></c><c><v>3.2</v></c></row>
  </sheetData></worksheet>`
  const file = new File(
    [zipSync({ 'xl/sharedStrings.xml': strToU8(shared), 'xl/worksheets/sheet1.xml': strToU8(sheet) })],
    '分镜.xlsx',
  )
  const text = await readDocumentText(file)
  assert.equal(text, '工作表 1：\n镜头\t时长\n开场\t3.2')
})

await check('pptx：按页码排序并保留页序', async () => {
  const slide = (value) => `<p:sld><p:cSld><a:p><a:r><a:t>${value}</a:t></a:r></a:p></p:cSld></p:sld>`
  const file = new File(
    [
      zipSync({
        'ppt/slides/slide2.xml': strToU8(slide('第二页')),
        'ppt/slides/slide10.xml': strToU8(slide('第十页')),
        'ppt/slides/slide1.xml': strToU8(slide('第一页')),
      }),
    ],
    '提案.pptx',
  )
  const text = await readDocumentText(file)
  assert.match(text, /第 1 页：\n第一页[\s\S]*第 2 页：\n第二页[\s\S]*第 3 页：\n第十页/)
})

await check('纯文本：Markdown 原样保留', async () => {
  const file = new File(['# 标题\n\n- 要点一\n- 要点二'], 'note.md', { type: 'text/markdown' })
  assert.equal(await readDocumentText(file), '# 标题\n\n- 要点一\n- 要点二')
})

await check('RTF：段落与转义文字可读', async () => {
  const file = new File(['{\\rtf1\\ansi Hello\\par 世界}'], 'note.rtf')
  assert.equal(await readDocumentText(file), 'Hello\n 世界')
})

await check('超长文本：截断并标注总字数', async () => {
  const file = new File(['字'.repeat(MAX_DOCUMENT_CHARS + 500)], 'long.txt', { type: 'text/plain' })
  const text = await readDocumentText(file)
  assert.ok(text.length > MAX_DOCUMENT_CHARS)
  assert.match(text, /已截断，原文共/)
})

await check('旧版 .doc：没有文字层时返回空字符串，交给 UI 提示', async () => {
  const file = new File([new Uint8Array([1, 2, 3, 4])], 'old.doc')
  assert.equal(canExtractDocument(file), false)
  assert.equal(await readDocumentText(file), '')
})

await vite.close()
console.log(`\n附件文字提取回归通过：${passed} 项`)
