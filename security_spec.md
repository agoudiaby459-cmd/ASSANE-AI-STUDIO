# Security Specification — ASSANE AI Firestore Rules

## 1. Data Invariants
1. **Owner Isolation**: Every user profile (`/users/{userId}`), settings document (`/userSettings/{userId}`), project (`/projects/{projectId}`), and project subcollection resource (`files`, `branding`, `tables`, `conversations`, `messages`, `operations`) is strictly scoped to `request.auth.uid`.
2. **Email Verification**: All mutations require a verified account (`request.auth.token.email_verified == true`).
3. **No Privilege Escalation**: `users/{userId}.role` is locked to `'member'` on create and immutable on update.
4. **Master Gate Sync**: Every project subcollection read/write validates parent project ownership via `get(/databases/$(database)/documents/projects/$(projectId)).data.ownerId == request.auth.uid` on document operations and `resource.data.ownerId == request.auth.uid` on list queries.
5. **Immutable Provenance & Temporal Integrity**: `ownerId`, `projectId`, `id`, and `createdAt` cannot be modified after creation. `createdAt` and `updatedAt` must strictly equal `request.time`.

## 2. Dirty Dozen Adversarial Payloads
1. **Unauthenticated Project Create**: `{ id: "p1", ownerId: "anon", name: "Test" }` without `request.auth` -> `PERMISSION_DENIED`.
2. **Shadow Field Injection on User Profile**: `{ uid: "u1", email: "a@b.com", displayName: "A", role: "member", isAdmin: true, ... }` -> `PERMISSION_DENIED` (`hasOnly` rejects `isAdmin`).
3. **Self-Assigned Admin Role**: `{ uid: "u1", email: "a@b.com", displayName: "A", role: "admin", ... }` -> `PERMISSION_DENIED`.
4. **Owner Spoofing on Project Create**: Signed in as `u1`, sending `ownerId: "u2"` -> `PERMISSION_DENIED`.
5. **Oversized ID Poisoning**: Document ID of 200 characters or invalid chars `../bad` -> `PERMISSION_DENIED` (`isValidId`).
6. **Client-Forged Timestamp**: `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
7. **Unverified Email Mutation**: `email_verified: false` attempting project creation -> `PERMISSION_DENIED`.
8. **Cross-Tenant Project Subcollection Write**: User `u2` attempting to create `/projects/p1/files/f1` when `p1.ownerId == "u1"` -> `PERMISSION_DENIED`.
9. **Blanket List Scraping**: Listing `/projects` without `where('ownerId', '==', uid)` -> `PERMISSION_DENIED`.
10. **Immutable Field Mutation**: Updating `project.ownerId` or `project.createdAt` -> `PERMISSION_DENIED`.
11. **Unbounded Array Poisoning**: Creating `/projects/p1/tables/t1` with 31 columns -> `PERMISSION_DENIED`.
12. **Message Tampering**: Attempting `update` on an existing `/projects/p1/conversations/c1/messages/m1` -> `PERMISSION_DENIED`.
