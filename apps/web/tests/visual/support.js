const binding = /\{\{([\w.$]+)\}\}/g
const lookup = (scope, path) => path.split('.').reduce((value, key) => value?.[key], scope)
const read = (scope, source) => lookup(scope, source.slice(2, -2))
const interpolate = (scope, source) => source.replaceAll(binding, (_, path) => String(lookup(scope, path) ?? ''))

function render(node, scope, parent) {
  if (node.nodeType === Node.TEXT_NODE) {
    parent.append(document.createTextNode(interpolate(scope, node.data)))
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return
  if (node.localName === 'sc-if' || node.localName === 'sc-for') {
    const scopes = node.localName === 'sc-if' ? (read(scope, node.getAttribute('value')) ? [scope] : [])
      : read(scope, node.getAttribute('list')).map(item => ({ ...scope, [node.getAttribute('as')]: item }))
    for (const nested of scopes) for (const child of node.childNodes) render(child, nested, parent)
    return
  }
  const element = node.cloneNode(false)
  for (const { name, value, namespaceURI } of node.attributes) {
    if (name === 'ref' || name.startsWith('on')) element.removeAttribute(name)
    else if (value.includes('{{')) element.setAttributeNS(namespaceURI, name, interpolate(scope, value))
  }
  for (const child of node.childNodes) render(child, scope, element)
  parent.append(element)
}

globalThis.DCLogic = class DCLogic {}

customElements.define('x-dc', class extends HTMLElement {
  async renderSnapshot(Component, props, state) {
    const template = [...this.childNodes]
    const component = new Component(props)
    Object.assign(component.state, state)
    const scope = component.renderVals()
    const fragment = document.createDocumentFragment()
    for (const node of template) {
      if (node.localName === 'helmet') document.head.append(...node.children)
      else render(node, scope, fragment)
    }
    this.replaceChildren(fragment)
    await document.fonts.ready
  }
})
