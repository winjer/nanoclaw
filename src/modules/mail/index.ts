/**
 * Mail module barrel — the surface `src/cli/resources/mail.ts` consumes.
 */
export {
  bridgeStatus,
  createFolder,
  fetchHeaders,
  listFolders,
  moveMessage,
  readMessage,
  searchMail,
  setFlag,
} from './client.js';
export type { FolderInfo, MailSummary } from './client.js';
export { sendToSelf } from './send.js';
