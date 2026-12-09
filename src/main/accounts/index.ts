// M12 帳號資料夾的對外介面（ARCHITECTURE〈模組化介面〉）。
export {
  ACCOUNT_ERROR_CODES,
  accountKey,
  applyDecision,
  decideAccount,
  isAccountFolder,
  listAccountFolders,
  moveLegacyData,
  nextFolder,
  parseRegistry,
  readRegistry,
  writeRegistry,
  type AccountDecision,
  type AccountErrorCode,
  type AccountRegistry,
  type LegacyMoveResult,
  type RegistryRead,
} from './account-registry.js';
export { INITIAL_SEND_GUARD, nextSendGuard, type SendGuard } from './send-guard.js';
