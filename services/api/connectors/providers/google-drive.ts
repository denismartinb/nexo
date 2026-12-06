import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { FetchLike } from '../oauth.ts'

const driveSearchInput = z.object({
  query: z.string().trim().min(1).max(300),
  mimeType: z.string().trim().max(120).optional(),
  maxResults: z.number().int().min(1).max(25).default(10),
}).strict()

const driveReadInput = z.object({
  fileId: z.string().trim().min(1).max(200),
}).strict()

const driveCreateDocInput = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().min(1).max(100_000),
  folderId: z.string().trim().min(1).max(200).optional(),
}).strict()

function escapeDriveQuery(text: string) {
  return text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

export async function executeGoogleDriveTool(
  toolName: string,
  input: Record<string, unknown>,
  accessToken: string,
  fetchFn: FetchLike = fetch,
): Promise<unknown> {
  const authHeader = { Authorization: `Bearer ${accessToken}` }

  switch (toolName) {
    case 'drive.search': {
      const args = driveSearchInput.parse(input)
      const qParts = [`name contains '${escapeDriveQuery(args.query)}'`, 'trashed = false']
      if (args.mimeType) qParts.push(`mimeType = '${escapeDriveQuery(args.mimeType)}'`)
      const params = new URLSearchParams({
        q: qParts.join(' and '),
        pageSize: String(args.maxResults),
        fields: 'files(id,name,mimeType,modifiedTime,webViewLink)',
      })
      const res = await fetchFn(`https://www.googleapis.com/drive/v3/files?${params}`, { headers: authHeader })
      if (!res.ok) throw new Error(`Error al buscar en Google Drive (${res.status}).`)
      const data = await res.json() as { files?: { id: string; name: string; mimeType: string; modifiedTime?: string; webViewLink?: string }[] }
      const files = data.files ?? []
      return { files, total: files.length }
    }
    case 'drive.read': {
      const args = driveReadInput.parse(input)
      const metaRes = await fetchFn(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}?fields=id,name,mimeType,modifiedTime,webViewLink`,
        { headers: authHeader },
      )
      if (!metaRes.ok) throw new Error(`Error al leer metadatos en Google Drive (${metaRes.status}).`)
      const meta = await metaRes.json() as { id: string; name: string; mimeType: string; modifiedTime?: string; webViewLink?: string }
      const isGoogleDoc = meta.mimeType === 'application/vnd.google-apps.document'
      const contentUrl = isGoogleDoc
        ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}/export?mimeType=text/plain`
        : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}?alt=media`
      const contentRes = await fetchFn(contentUrl, { headers: authHeader })
      if (!contentRes.ok) throw new Error(`Error al leer el archivo en Google Drive (${contentRes.status}).`)
      const content = (await contentRes.text()).slice(0, 50_000)
      return { ...meta, content }
    }
    case 'drive.create_doc': {
      const args = driveCreateDocInput.parse(input)
      const boundary = `nexo_${randomUUID().replace(/-/g, '')}`
      const metadata = {
        name: args.title,
        mimeType: 'application/vnd.google-apps.document',
        ...(args.folderId ? { parents: [args.folderId] } : {}),
      }
      const multipart = [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        JSON.stringify(metadata),
        `--${boundary}`,
        'Content-Type: text/plain; charset=UTF-8',
        '',
        args.content,
        `--${boundary}--`,
      ].join('\r\n')
      const res = await fetchFn('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink', {
        method: 'POST',
        headers: {
          ...authHeader,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipart,
      })
      if (!res.ok) throw new Error(`Error al crear documento en Google Drive (${res.status}).`)
      const created = await res.json() as { id: string; name: string; webViewLink?: string }
      return { fileId: created.id, title: created.name, webViewLink: created.webViewLink, status: 'created' }
    }
    default:
      throw new Error(`Herramienta de Google Drive desconocida: ${toolName}`)
  }
}
