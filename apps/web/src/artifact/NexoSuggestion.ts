import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { EditProposal } from '../../../../packages/contracts/src/artifacts'

const key=new PluginKey<EditProposal|undefined>('nexo-suggestion')
export const NexoSuggestion=Extension.create({
  name:'nexoSuggestion',
  addProseMirrorPlugins(){return [new Plugin({key,
    state:{init:()=>undefined,apply(transaction,previous){if(transaction.getMeta(key)!==undefined)return transaction.getMeta(key)||undefined;return transaction.docChanged?undefined:previous}},
    props:{decorations(state){const proposal=key.getState(state);if(!proposal||proposal.state!=='proposed')return DecorationSet.empty
      const decorations=proposal.changes.flatMap(change=>{
        if(change.from<1||change.to>state.doc.content.size)return []
        const insert=Decoration.widget(change.to,()=>{const span=document.createElement('span');span.className='nexo-insertion';span.textContent=change.insert;span.setAttribute('aria-label','Propuesta: '+change.insert);span.contentEditable='false';return span},{side:1})
        return change.from===change.to?[insert]:[Decoration.inline(change.from,change.to,{class:'nexo-deletion'}),insert]
      });return DecorationSet.create(state.doc,decorations)
    }}
  })]}
})
export function setNexoProposal(editor:import('@tiptap/core').Editor,proposal?:EditProposal){editor.view.dispatch(editor.state.tr.setMeta(key,proposal??false))}
