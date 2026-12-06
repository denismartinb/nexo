import { randomUUID } from 'node:crypto'
import { deliverableCsp, type Cell, type DeliverableDraft } from '../../../apps/web/src/deliverable-contract.ts'
import type { RunnerWorkspace } from '../workspace.ts'

export const exportTypes = {
  md: 'text/markdown; charset=utf-8', csv: 'text/csv; charset=utf-8', json: 'application/json',
  html: 'text/html; charset=utf-8', pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
export const formats = {
  document: ['md', 'pdf', 'docx'], table: ['csv', 'xlsx'], chart: ['json'], slides: ['html', 'pdf'],
} as const
const filter = `function Image(image) return image.caption end
function Link(link) return link.content end
function RawInline() return {} end
function RawBlock() return {} end
`
const spreadsheet = `import json, sys
from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
with open(sys.argv[1], encoding="utf-8") as file:
    data = json.load(file)
book = Workbook()
sheet = book.active
for index, row in enumerate([data["columns"], *data["rows"]], 1):
    for column, value in enumerate(row, 1):
        if isinstance(value, str):
            cell = sheet.cell(index, column, ILLEGAL_CHARACTERS_RE.sub("", value))
            cell.data_type = "s"
        elif value is not None:
            sheet.cell(index, column, value)
sheet.freeze_panes = "A2"
sheet.auto_filter.ref = sheet.dimensions
book.save(sys.argv[2])
`
const escapeHtml = (raw: string) => raw.replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
const csvCell = (cell: Cell) => {
  let value = cell == null ? '' : String(cell)
  if (typeof cell === 'string' && /^(?:\s*[=+@-]|[\t\r\n])/u.test(value)) value = "'" + value
  return '"' + value.replaceAll('"', '""') + '"'
}
export const csv = (rows: Cell[][]) => rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n'

function html(title: string, body: string, slides: boolean) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${deliverableCsp}">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>
*{box-sizing:border-box}body{color:#141414;background:#faf7f2;font:16px/1.55 system-ui,sans-serif;margin:0;overflow-wrap:anywhere}
main{max-width:760px;margin:auto;padding:clamp(16px,5vw,44px);background:#fff}
h1,h2,h3{line-height:1.15}pre{white-space:pre-wrap}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:.4em;text-align:left}
.slide{min-height:54vh;border-radius:20px;margin-block:16px;padding:clamp(16px,5vw,48px);background:#f3eee5;border-top:5px solid #ff4a1c}
.slide h2{font-size:clamp(24px,4vw,42px)}.slide small{color:#5e5a52}
@media print{body,main{background:#fff}main{padding:0;max-width:none}.slide{min-height:0;margin:0;break-before:page}.slide:first-child{break-before:auto}}
${slides ? '@page{size:A4 landscape;margin:12mm}' : '@page{size:A4;margin:16mm}'}
</style></head><body><main>${body}</main></body></html>`
}

export async function uploadDeliverable(workspace: RunnerWorkspace, draft: DeliverableDraft) {
  const dir = 'entregables-' + randomUUID()
  const work = dir + '/work', out = dir + '/out'
  async function run(cmd: string, cwd = work, timeoutMs = 30_000) {
    const result = await workspace.exec(cmd, { cwd, timeoutMs })
    if (result.code !== 0 || result.timedOut) throw new Error('La conversión del entregable no se pudo completar.')
  }
  await run(`mkdir -p ${work} ${out}`, '.', 5000)
  try {
    const write = (ext: string, content: string) => workspace.writeFile(out + '/content.' + ext, content)
    const saveDraft = () => write('json', JSON.stringify(draft))
    if (draft.kind === 'table') {
      await saveDraft()
      await write('csv', csv([draft.columns, ...draft.rows]))
      await workspace.writeFile(work + '/spreadsheet.py', spreadsheet)
      await run('python3 spreadsheet.py ../out/content.json ../out/content.xlsx')
    } else if (draft.kind === 'chart') {
      await saveDraft()
    } else {
      await saveDraft()
      await workspace.writeFile(work + '/safe.lua', filter)
      async function markdown(text: string) {
        await workspace.writeFile(work + '/input.md', text)
        await run('pandoc --from=gfm-raw_html --to=html5 --lua-filter=safe.lua input.md -o output.html')
        return (await workspace.readFile(work + '/output.html')).toString('utf8')
      }
      const blocks = []
      if (draft.kind === 'document') {
        const body = await markdown(draft.markdown)
        await write('md', draft.markdown)
        await workspace.writeFile(work + '/document.html', body)
        await run('pandoc --from=html --to=docx document.html -o ../out/content.docx')
        blocks.push(body)
      } else {
        for (const [index, slide] of draft.slides.entries()) {
          blocks.push(`<section class="slide" aria-label="Diapositiva ${index + 1}"><small>${index + 1} / ${draft.slides.length}</small><h2>${escapeHtml(slide.title)}</h2>${await markdown(slide.markdown)}</section>`)
        }
      }
      await write('html', html(draft.title, blocks.join('\n'), draft.kind === 'slides'))
      await run('chromium --headless --no-sandbox --disable-gpu --disable-background-networking --no-pdf-header-footer --user-data-dir=chrome --print-to-pdf=../out/content.pdf ../out/content.html', work, 45_000)
    }
    return await workspace.uploadArtifact(out, { kind: draft.kind === 'slides' ? 'file' : draft.kind, title: draft.title })
  } finally {
    await workspace.exec(`rm -rf -- ${dir}`, { cwd: '.', timeoutMs: 5000 }).catch(() => undefined)
  }
}
