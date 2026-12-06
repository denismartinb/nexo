import { missionTitle } from './mission-title'
import type { Item,Mission } from './mission-types'
import { activeNodes,missionStatus,running,statusClass,stepState,subagentStatus } from './mission-utils'

export function LiveMissionList({ items, selected, mission, child, openMission, openChild }: {
  items: Item[]; selected: string; mission?: Mission; child: string
  openMission(id: string): void; openChild(id: string): void
}) {
  const nodes = activeNodes(mission)
  const selectedItem = items.find(item => item.id === selected) ?? (mission?.id === selected ? mission : undefined)
  const doneItems = items.filter(item => item.state === 'completed' && item.id !== selectedItem?.id)
  return <div className="nx-mission-list">
    <header><h2>Misiones</h2><span className="nx-count">{items.length}</span></header>
    <div className="nx-mission-cards">{items.filter(item => running(item.state) || item.id === selectedItem?.id).map(item =>
      <article className={'nx-mission-card' + (item.id === selectedItem?.id ? ' is-selected' : '')} key={item.id}>
        <button aria-current={item.id === selected ? 'page' : undefined} onClick={() => openMission(item.id)}>
          <span className="eyebrow">Misión con agentes</span><strong>{missionTitle(item.goal)}</strong><span className={'nx-status-pill ' + statusClass(item.state)}>{missionStatus(item)}</span>
        </button>
        {item.id === selected && nodes.length > 0 && <ul>{nodes.map(node =>
          <li key={node.id}><button aria-current={node.id === child ? 'page' : undefined} onClick={() => openChild(node.id)}>
            <span className={'nx-dot ' + statusClass(stepState(node, mission!))} aria-hidden="true" /><span>{node.title}</span><small>{subagentStatus(node, mission!)}</small>
          </button></li>)}</ul>}
      </article>)}</div>
    <details className="nx-mission-done">
      <summary>Hechas <span className="nx-count">{doneItems.length}</span></summary>
      {doneItems.map(item =>
        <button key={item.id} onClick={() => openMission(item.id)}><strong>{missionTitle(item.goal)}</strong><span className={'nx-status-pill ' + statusClass(item.state)}>{missionStatus(item)}</span></button>)}
    </details>
  </div>
}
