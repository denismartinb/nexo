import { parse } from 'yaml'
import { z } from 'zod'
import { checkedPlan, planSchema } from './mission.ts'

const recipes = parse(`
review-brief:
  parameters: [topic]
  nodes:
    - id: context
      title: Analizar el tema
      instruction: Extrae el contexto y las incógnitas sobre {{topic}} usando solo el objetivo.
      tool: research
      dependsOn: []
      risks: []
    - id: outline
      title: Esbozar el informe
      instruction: Propón una estructura breve para un informe sobre {{topic}}.
      tool: draft
      dependsOn: []
      risks: []
    - id: inspect
      title: Detectar un hueco
      instruction: Identifica una comprobación adicional necesaria antes de cerrar el informe.
      tool: expand
      dependsOn: [context, outline]
      risks: []
    - id: approval
      title: Revisar antes de publicar
      instruction: Autoriza que Nexo prepare la versión final. El MVP no publica contenido.
      tool: authorize
      dependsOn: [inspect]
      risks: [publication]
    - id: final
      title: Preparar versión final
      instruction: Redacta el informe final sin publicarlo.
      tool: draft
      dependsOn: [approval, context, outline]
      risks: []
`, { uniqueKeys: true, maxAliasCount: 0 })

const schema = z.record(z.string(), z.object({ parameters: z.array(z.string()), nodes: planSchema }))
const catalogue = schema.parse(recipes)

export function instantiate(name: string, params: Record<string, string>) {
  const recipe = Object.hasOwn(catalogue, name) ? catalogue[name] : undefined
  if (!recipe || Object.keys(params).length !== recipe.parameters.length || !recipe.parameters.every(key => Object.hasOwn(params, key))) {
    throw new Error('Receta o parámetros no válidos')
  }
  return checkedPlan(recipe.nodes.map(node => ({
    ...node,
    instruction: node.instruction.replace(/\{\{([a-z]+)\}\}/g, (_, key: string) => params[key]),
  })))
}
