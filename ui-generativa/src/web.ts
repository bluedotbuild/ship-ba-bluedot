/**
 * Entrada para usar la UI desde otra app React (apps/web, ruta /ui).
 * Importar también los estilos: `import '@upa/ui-generativa/styles.css'`.
 */
export { App } from './app/App'

/** Para que Jev (apps/web) pinte sus preguntas con los mismos componentes del catálogo. */
export { SpecView } from './renderer/SpecView'
export { buildTemplateSpec } from './pipeline/template'
export type { QuestionNode, Answer } from './contract/node'
