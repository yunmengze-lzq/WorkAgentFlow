import type { Graph } from './workbench.ts'

export function spaceGraph(graph: Graph): Graph {
  const levels = new Map<string, number>()
  const rows = new Map<number, number>()
  const positions = new Map<string, { x: number; y: number }>()
  const remaining = new Set(graph.nodes.map(node => node.id))
  while (remaining.size) {
    let progress = false
    for (const id of remaining) {
      const incoming = graph.edges.filter(edge => edge.to === id)
      if (incoming.some(edge => remaining.has(edge.from))) continue
      const level = Math.max(0, ...incoming.map(edge => (levels.get(edge.from) ?? 0) + 1))
      const row = rows.get(level) ?? 0
      levels.set(id, level); rows.set(level, row + 1)
      positions.set(id, { x: level * 248, y: row * 164 })
      remaining.delete(id)
      progress = true
    }
    if (!progress) return graph
  }
  return { ...graph, nodes: graph.nodes.map(node => ({ ...node, position: positions.get(node.id) ?? node.position })) }
}
