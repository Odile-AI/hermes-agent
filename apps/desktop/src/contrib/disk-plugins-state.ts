import { atom } from 'nanostores'

/** True while a disk-plugin folder scan is in flight; shared by the runtime
 *  loader and the boot navigation restore without importing the loader (and
 *  the plugin SDK) onto the first route. */
export const $diskPluginsScanPending = atom(false)
