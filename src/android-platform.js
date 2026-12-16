import './android.css'
import { storage as localStorageFor } from './platform.js'
import { setupDemo } from './android-shop.js'

export async function connect() {
  const demo = import.meta.env.MODE === 'rustore-demo'
  return {
    identity: demo ? 'rustore_demo' : 'rustore',
    service: demo ? 'Демо · без списаний' : 'Игра без сети',
    test: demo,
    ready() {},
    gameplay() {},
  }
}
export function storage(sdk) {
  const store = localStorageFor(sdk)
  if (import.meta.env.MODE === 'rustore-demo') setupDemo(sdk, store.state)
  return store
}
