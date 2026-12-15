// The account's own folder, users/{userId}/, as a whole. Each kind of data in
// it belongs to its own module (contact, profile, plans, …), and account
// erasure calls every one of them. This is the backstop that runs after them:
// it deletes anything still in the folder, such as a kind of data the code no
// longer names. Server-only.
import { listKeys, deleteObjects } from './storage'

/**
 * Deletes whatever is left under the account's folder, except under `keep`
 * (folder names inside it, e.g. 'portage-flags/', whose module must decide
 * when its entries go).
 */
export async function eraseUserFolderLeftovers(userId: string, keep: string[] = []): Promise<void> {
  const prefix = `users/${userId}/`
  const kept = keep.map(k => prefix + k)
  await deleteObjects((await listKeys(prefix)).filter(k => !kept.some(p => k.startsWith(p))))
}
