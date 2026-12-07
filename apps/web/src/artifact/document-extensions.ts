import Mention from '@tiptap/extension-mention'
import TaskItem from '@tiptap/extension-task-item'
import { Plugin } from '@tiptap/pm/state'
import type { Collaborator } from '../../../../packages/contracts/src/artifacts'
export const DocumentTask=TaskItem.extend({
  addAttributes(){return {...this.parent?.(),taskId:{default:null}}},
  addProseMirrorPlugins(){return [...(this.parent?.()??[]),new Plugin({appendTransaction(_transactions,_old,state){const tr=state.tr;state.doc.descendants((node,pos)=>{if(node.type.name==='taskItem'&&!node.attrs.taskId)tr.setNodeMarkup(pos,undefined,{...node.attrs,taskId:crypto.randomUUID()})});return tr.docChanged?tr:null}})]},
}).configure({nested:true})
export function documentMention(people:Collaborator[]){return Mention.configure({HTMLAttributes:{class:'document-mention'},suggestion:{
  items:({query})=>people.filter(person=>!person.isNexo&&(person.name+' '+person.email).toLowerCase().includes(query.toLowerCase())).slice(0,5),
  render:()=>{
    let menu:HTMLDivElement|undefined,active=0,choose:((index:number)=>void)|undefined,count=0
    function clear(){menu?.remove();menu=undefined}
    return {onStart(props){menu=document.createElement('div');menu.className='nexo-mention-menu';menu.setAttribute('role','listbox');document.body.appendChild(menu);this.onUpdate?.(props)},
      onUpdate(props){if(!menu)return;menu.replaceChildren();active=0;count=props.items.length;choose=index=>{const person=props.items[index];if(person)props.command({id:person.email,label:person.name})}
        props.items.forEach((person,index)=>{const button=document.createElement('button');button.type='button';button.textContent=person.name;button.setAttribute('role','option');button.onmousedown=event=>{event.preventDefault();choose?.(index)};menu!.appendChild(button)});
        const rect=props.clientRect?.();if(rect){menu.style.left=rect.left+'px';menu.style.top=rect.bottom+8+'px'}
      },onKeyDown({event}){if(event.key==='Escape'){clear();return true}if(['ArrowDown','ArrowUp'].includes(event.key)){active=(active+(event.key==='ArrowDown'?1:-1)+count)%Math.max(1,count);menu?.querySelectorAll('button').forEach((button,index)=>button.setAttribute('aria-selected',String(index===active)));return true}if(event.key==='Enter'&&count){choose?.(active);return true}return false},onExit:clear}
  },
}})}
