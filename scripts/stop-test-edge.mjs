import { stopEdge, testPort } from './test-edge.mjs'

console.log(JSON.stringify(await stopEdge(testPort()), null, 2))
