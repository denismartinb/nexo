import { createContext, useContext } from 'react'
import type { ArtifactSelection } from '../../../../packages/contracts/src/artifacts'
export type { ArtifactSelection } from '../../../../packages/contracts/src/artifacts'
export const SelectionContext = createContext<{selection?:ArtifactSelection;setSelection:(selection?:ArtifactSelection)=>void}>({setSelection:()=>{}})
export const useArtifactSelection = () => useContext(SelectionContext)
