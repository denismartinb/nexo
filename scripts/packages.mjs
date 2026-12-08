// Paquetes del monorepo, en orden de dependencia. Una sola lista para setup, test y audit.
export const packages = [
  { dir: 'packages/contracts', build: true, test: 'test' },
  { dir: 'packages/sheet' },
  { dir: 'packages/pdf' },
  // P21: sus pruebas (proyectos, sitios publicados, runner de proyectos) no corrían en `npm test`.
  { dir: 'services/projects', test: 'test' },
  { dir: 'services/runner', check: true, test: 'test' },
  { dir: 'services/api', check: true, test: 'test' },
  { dir: 'apps/web', build: true, test: 'test' },
  { dir: 'services/browser-worker', test: 'test', needsBrowser: true },
  { dir: 'services/claude-worker', test: 'test' },
  { dir: 'services/pdf-renderer', check: true, test: 'test', needsBrowser: true },
  { dir: 'evals', test: 'test' },
]

export function requireNode24() {
  const major = Number(process.versions.node.split('.')[0])
  if (major !== 24) {
    console.error(`Nexo necesita Node 24 (.nvmrc); estás usando ${process.versions.node}.`)
    process.exit(1)
  }
}
