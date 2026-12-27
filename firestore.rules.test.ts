/**
 * Firestore Security Rules Verification Spec (Dirty Dozen Suite)
 * Documents expected PERMISSION_DENIED outcomes for adversarial payloads.
 */

export interface DirtyDozenCase {
  id: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  rationale: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 'DD-01',
    collectionPath: 'projects/proj_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Unauthenticated request rejected by isSignedIn()',
  },
  {
    id: 'DD-02',
    collectionPath: 'users/u1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Shadow field isAdmin rejected by keys().hasOnly()',
  },
  {
    id: 'DD-03',
    collectionPath: 'users/u1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Role other than member rejected by isValidUserProfile()',
  },
  {
    id: 'DD-04',
    collectionPath: 'projects/proj_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Mismatched ownerId rejected by ownerId == request.auth.uid',
  },
  {
    id: 'DD-05',
    collectionPath: 'projects/bad..id',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Invalid document ID rejected by isValidId()',
  },
  {
    id: 'DD-06',
    collectionPath: 'projects/proj_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Client-forged createdAt rejected by createdAt == request.time',
  },
  {
    id: 'DD-07',
    collectionPath: 'projects/proj_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Unverified email rejected by isEmailVerified()',
  },
  {
    id: 'DD-08',
    collectionPath: 'projects/proj_1/files/file_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Non-owner rejected by Master Gate get() on parent project',
  },
  {
    id: 'DD-09',
    collectionPath: 'projects',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    rationale: 'Unscoped list query rejected by resource.data.ownerId == request.auth.uid',
  },
  {
    id: 'DD-10',
    collectionPath: 'projects/proj_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Mutation of immutable ownerId or createdAt rejected',
  },
  {
    id: 'DD-11',
    collectionPath: 'projects/proj_1/tables/tbl_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Columns array exceeding 30 items rejected by Total Array Guarding',
  },
  {
    id: 'DD-12',
    collectionPath: 'projects/proj_1/conversations/conv_1/messages/msg_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Messages are immutable append-only records',
  },
  {
    id: 'DD-13',
    collectionPath: 'projects/proj_1/missions/mission_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Shadow field or oversized tasks array (>30) rejected by isValidCollaborativeMission()',
  },
  {
    id: 'DD-14',
    collectionPath: 'projects/proj_1/missions/mission_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Completed/failed/partial mission locked by existing().status == running terminal gate',
  },
];
