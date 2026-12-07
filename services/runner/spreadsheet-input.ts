import ExcelJS from 'exceljs'

export async function readWorkbook(data: Buffer) {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(data as unknown as ExcelJS.Buffer, {
    ignoreNodes: ['drawing', 'picture', 'tableParts', 'dataValidations', 'conditionalFormatting'],
  })
  let budget = 100_000
  let truncated = false
  const sheets = workbook.worksheets.flatMap(sheet => {
    if (budget <= 0) { truncated = true; return [] }
    const rows: { row: number; cells: Record<string, string> }[] = []
    sheet.eachRow(row => {
      const cells: Record<string, string> = {}
      row.eachCell(cell => {
        const value = cell.text
        if (budget <= 0) { truncated = true; return }
        cells[cell.address] = value.slice(0, 2000)
        if (value.length > 2000) truncated = true
        budget -= cells[cell.address].length + 16
      })
      if (Object.keys(cells).length) rows.push({ row: row.number, cells })
    })
    return [{ name: sheet.name, rows }]
  })
  return { sheets, truncated }
}
