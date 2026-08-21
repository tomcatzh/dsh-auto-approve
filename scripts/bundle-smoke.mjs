import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const source = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
let registration
const context = {
  window: {
    __ModuleLoader__: {
      load(value) { registration = value },
    },
  },
}
vm.runInNewContext(source, context)
if (registration?.id !== 'dsh-auto-approve' || typeof registration.factory !== 'function') {
  throw new Error('client bundle did not register dsh-auto-approve')
}
console.log('client bundle smoke: ok')
