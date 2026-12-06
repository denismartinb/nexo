import type { Request, RequestHandler, Response } from 'express'
import type { ModelCatalog } from './model-catalog.ts'

type OwnerCheck = (req: Request, res: Response) => void | Promise<void>

export function modelCatalogRoute(catalog: Pick<ModelCatalog, 'list'>, requireOwner: OwnerCheck): RequestHandler {
  return async (req, res, next) => {
    try {
      await requireOwner(req, res)
      res.json(await catalog.list())
    } catch (error) {
      next(error)
    }
  }
}
