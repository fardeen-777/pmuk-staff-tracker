// ============================================================================
// Storage adapter — the ONLY module the screens use for data.
// It forwards every call to one of two implementations with the same functions:
//   store.local.ts   Phase 1: data in this browser (IndexedDB). Used when no database is configured.
//   store.remote.ts  Phase 2: the shared Supabase database (supabase/schema.sql). Used when config.ts has a URL and key.
// ============================================================================

import * as L from './store.local';
import * as R from './store.remote';
import { REMOTE } from '../config';

export { StoreError, leaveText, resignText } from './store.local';
export type {
  ActResult, ActivityFilter, ImportResult, LeaveInput, LoginListRow, ManualUserInput, Model, RejoinInput, RemoveInput, ResignInput, SearchResult, StaffInput,
  StoreEvent, TransferInput, UserRow,
} from './store.local';

type Api = Omit<typeof L, 'StoreError' | 'leaveText' | 'resignText'>;
// The remote side must offer every function the local side has, with compatible types.
const impl: Api = REMOTE ? (R as unknown as Api) : L;
const _typeCheck: { [K in keyof Api]: unknown } = R; // compile error here = store.remote.ts is missing a function
void _typeCheck;

function fwd<K extends keyof Api>(k: K): Api[K] {
  return ((...a: unknown[]) => (impl[k] as (...x: unknown[]) => unknown)(...a)) as Api[K];
}

export const isRemote = REMOTE;
export const ready = fwd('ready');
export const storageKind = fwd('storageKind');
export const subscribe = fwd('subscribe');
export const login = fwd('login');
export const logout = fwd('logout');
export const restoreSession = fwd('restoreSession');
export const changePassword = fwd('changePassword');
export const loadModel = fwd('loadModel');
export const findActiveByStaffId = fwd('findActiveByStaffId');
export const search = fwd('search');
export const listActivity = fwd('listActivity');
export const markRead = fwd('markRead');
export const addStaff = fwd('addStaff');
export const updateStaff = fwd('updateStaff');
export const removeStaff = fwd('removeStaff');
export const restoreStaff = fwd('restoreStaff');
export const markReviewed = fwd('markReviewed');
export const transferStaff = fwd('transferStaff');
export const saveLeave = fwd('saveLeave');
export const closeLeave = fwd('closeLeave');
export const applyResignation = fwd('applyResignation');
export const rejoinStaff = fwd('rejoinStaff');
export const postTrainee = fwd('postTrainee');
export const askUndo = fwd('askUndo');
export const recruitList = fwd('recruitList');
export const recruitSave = fwd('recruitSave');
export const recruitDelete = fwd('recruitDelete');
export const recruitImport = fwd('recruitImport');
export const deleteRecord = fwd('deleteRecord');
export const restoreRecord = fwd('restoreRecord');
export const extendTraining = fwd('extendTraining');
export const actOnRequest = fwd('actOnRequest');
export const cancelRequest = fwd('cancelRequest');
export const editRequest = fwd('editRequest');
export const undoRequest = fwd('undoRequest');
export const quietly = fwd('quietly');
export const undoTransfer = fwd('undoTransfer');
export const markNoticesRead = fwd('markNoticesRead');
export const startConfirmation = fwd('startConfirmation');
export const uploadFile = fwd('uploadFile');
export const downloadFile = fwd('downloadFile');
export const deleteFile = fwd('deleteFile');
export const updateRemarks = fwd('updateRemarks');
export const setPerm = fwd('setPerm');
export const saveComment = fwd('saveComment');
export const deleteComment = fwd('deleteComment');
export const markCommentSeen = fwd('markCommentSeen');
export const listUsers = fwd('listUsers');
export const saveManualUser = fwd('saveManualUser');
export const updateLogin = fwd('updateLogin');
export const loginList = fwd('loginList');
export const addArea = fwd('addArea');
export const addBranch = fwd('addBranch');
export const renameOffice = fwd('renameOffice');
export const setOfficeCode = fwd('setOfficeCode');
export const setOfficeContact = fwd('setOfficeContact');
export const setSamity = fwd('setSamity');
export const setOfficeActive = fwd('setOfficeActive');
export const moveBranch = fwd('moveBranch');
export const saveDesignations = fwd('saveDesignations');
export const renameDesignation = fwd('renameDesignation');
export const saveSettings = fwd('saveSettings');
export const commitImport = fwd('commitImport');
export const exportBackup = fwd('exportBackup');
export const restoreBackup = fwd('restoreBackup');
export const resetDemo = fwd('resetDemo');
export const demoLogins = fwd('demoLogins');
