# Spécification de sécurité Firestore — AI Project Architect Studio

## 1. Invariants de données

1. **Isolation stricte des utilisateurs (`/users/{userId}`)**: Aucun utilisateur non-administrateur ne peut lire ou modifier le profil d'un autre utilisateur. L'auto-attribution du rôle `admin` ou `architect` lors de l'inscription ou d'une mise à jour de profil est bloquée.
2. **Propriété immuable des projets (`/projects/{projectId}`)**: Un projet appartient exclusivement à son `ownerId` (`request.auth.uid`), sauf intervention d'un administrateur vérifié. `ownerId` et `createdAt` sont strictement immuables.
3. **Verrouillage d'intégrité temporelle**: Tous les champs `createdAt` et `updatedAt` doivent correspondre à `request.time`.
4. **Validation des identifiants et limites de taille**: Tous les IDs de chemin respectent `^[a-zA-Z0-9_\-]+$` (<= 128 caractères). Toutes les chaînes et tableaux sont bornés en taille pour empêcher les attaques par saturation.
5. **Administration vérifiée**: L'administrateur initial (`ulrichzamb@gmail.com` avec `email_verified == true`) et les documents présents dans `/admins/{uid}` détiennent seuls les droits d'écriture sur `/catalog_items`, `/admins` et `/studio_settings`.
6. **Immutabilité des journaux (`/activity_logs`, `/generation_history`)**: Les utilisateurs authentifiés ne peuvent créer et consulter que leurs propres entrées, et ne peuvent pas falsifier l'historique existant.
7. **Coffre chiffré (`/integration_vault/{entryId}`)**: Seules des enveloppes chiffrées AES-256-GCM (`algorithm == 'aes-256-gcm'`, `keyDerivation == 'scrypt-v1'`) peuvent être stockées pour le propriétaire vérifié (`ulrichzamb@gmail.com` avec `email_verified == true` et `ownerUid == request.auth.uid`). `ownerUid`, `projectId`, `serviceId`, `fieldKey` et `createdAt` sont immuables après création.

## 2. Les charges utiles hostiles ("Dirty Dozen")

1. **Escalade de rôle à l'inscription**: `POST /users/attacker` avec `{ role: "admin" }`. -> `PERMISSION_DENIED`.
2. **Escalade de rôle en mise à jour**: `PATCH /users/user1` avec `{ role: "admin" }`. -> `PERMISSION_DENIED`.
3. **Lecture PII croisée**: `GET /users/victimUid` en tant que `user1`. -> `PERMISSION_DENIED`.
4. **Usurpation d'email administrateur non vérifié**: `email == "ulrichzamb@gmail.com"` mais `email_verified == false`. -> `PERMISSION_DENIED`.
5. **Champ fantôme ("Shadow Update") sur projet**: `PATCH /projects/p1` avec `{ name: "Ok", isFeaturedAdmin: true }`. -> `PERMISSION_DENIED`.
6. **Vol de propriété de projet**: `PATCH /projects/p1` en modifiant `ownerId` vers un autre UID. -> `PERMISSION_DENIED`.
7. **Requête `list` globale sur projets**: `LIST /projects` sans filtre `ownerId == request.auth.uid` par un non-admin. -> `PERMISSION_DENIED`.
8. **Poisoning d'ID de document**: `PUT /projects/../../etc/passwd` ou chaîne de 500 caractères. -> `PERMISSION_DENIED`.
9. **Falsification de timestamp**: `POST /projects/p2` avec `createdAt` antérieur d'un an. -> `PERMISSION_DENIED`.
10. **Référence parent orpheline dans `generation_history`**: `POST /generation_history/g1` avec un `projectId` inexistant ou appartenant à un autre utilisateur. -> `PERMISSION_DENIED`.
11. **Modification de catalogue par utilisateur standard**: `POST /catalog_items/c1` par un rôle `user`. -> `PERMISSION_DENIED`.
12. **Modification d'un projet archivé**: `PATCH /projects/p1` lorsque `existing().status == "archive"` sans passer par une action de réouverture ou un admin, ou altération de type sur `promptsCount`. -> `PERMISSION_DENIED`.
13. **Accès non autorisé ou falsification d'enveloppe dans `/integration_vault`**: Lecture/écriture par un tiers, modification de `ownerUid`/`projectId`, ou injection d'un champ non chiffré. -> `PERMISSION_DENIED`.
