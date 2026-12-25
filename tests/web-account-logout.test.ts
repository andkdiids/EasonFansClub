import assert from 'node:assert/strict'
import test from 'node:test'
import { openWebAccountLogoutSelection } from '../lib/web-account-logout'
test('existing logout entry navigates only a managed document to explicit account logout selection', () => {
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const routes: string[] = []
  const dataset: Record<string, string> = {}
  try {
    Object.defineProperty(globalThis,'document',{configurable:true,value:{documentElement:{dataset}}})
    Object.defineProperty(globalThis,'window',{configurable:true,value:{location:{assign:(path:string)=>routes.push(path)}}})
    assert.equal(openWebAccountLogoutSelection(),false)
    assert.deepEqual(routes,[])
    dataset.ecfcAccountView='1'
    assert.equal(openWebAccountLogoutSelection(),true)
    assert.deepEqual(routes,['/settings/accounts#logout'])
  } finally {
    if(documentDescriptor)Object.defineProperty(globalThis,'document',documentDescriptor);else Reflect.deleteProperty(globalThis,'document')
    if(windowDescriptor)Object.defineProperty(globalThis,'window',windowDescriptor);else Reflect.deleteProperty(globalThis,'window')
  }
})
