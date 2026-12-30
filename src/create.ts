import { createBase } from './files'
import { currentSession, type BaseSession } from './runtime'

/** `folder` names it; `path` is the row of the file tree: a file creates beside itself, a folder inside it. Without either it is the active file's folder. */
interface CreateInput { folder?: string; path?: string }

async function targetFolder(session: BaseSession, input: CreateInput | undefined): Promise<string> {
  session.assertActive()
  const path = input?.folder === undefined && input?.path ? input.path : undefined
  const parent = (file: string): string => file.slice(0, Math.max(0, file.lastIndexOf('/')))
  if (path === undefined) return input?.folder ?? input?.path ?? parent(session.api.getState().activePath ?? '')
  // The realm answers at once, while the index can still be starting.
  const file = await session.run(() => session.api.realm.fileInfo(path))
  session.assertActive()
  return file ? parent(path) : path
}

export const createRevision = async (input: CreateInput): Promise<{ folder: string }> => ({ folder: await targetFolder(currentSession(), input) })
export const createPreview = createRevision
export async function createCommand(input: CreateInput) {
  const session = currentSession(), folder = await targetFolder(session, input)
  return session.run(() => createBase(session.api, folder, session))
}
